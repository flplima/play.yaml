/**
 * lanesModel.ts: the curves of the timeline's lanes (the song's tempo, and a
 * track's velocity and control changes), worked out from a compiled song.
 * No DOM here: TimelineLanes.tsx draws them.
 */
import { CC, DEFAULT_CONTROLS } from '@play.yaml/core';
import type { CompiledSong, TempoEvent } from '@play.yaml/core';

type CompiledTrack = CompiledSong['tracks'][number];

export interface Point {
  /** In quarter-note beats. */
  beat: number;
  value: number;
}

export interface Curve {
  /** The vertices of the line, in beat order: a jump is two on one beat. */
  points: Point[];
  /** Where a value is set. */
  dots: Point[];
}

const EPS = 1e-6;

/**
 * The tempo over the song, ramps as slopes. `dots` are the values to print:
 * the opening one, then each change where it is reached. Overlapping changes
 * resolve as core's tempoSegments does.
 */
export function tempoCurve(bpm: number, tempoMap: readonly TempoEvent[], end: number): Curve {
  const points: Point[] = [{ beat: 0, value: bpm }];
  const dots: Point[] = [{ beat: 0, value: bpm }];
  let last = points[0];
  const push = (beat: number, value: number) => {
    last = { beat, value };
    points.push(last);
  };
  for (const change of [...tempoMap].sort((a, b) => a.time - b.time)) {
    const from = Math.max(last.beat, change.time);
    const to = change.rampBeats > 0 ? Math.max(from, change.time + change.rampBeats) : from;
    if (from > last.beat) push(from, last.value);
    const changed = Math.abs(change.bpm - last.value) > EPS;
    push(to, change.bpm);
    // Two values on one beat: the later one is what sounds.
    if (Math.abs(dots[dots.length - 1].beat - to) < EPS) dots[dots.length - 1] = last;
    else if (changed) dots.push(last);
  }
  if (end > last.beat) push(end, last.value);
  return { points, dots };
}

/**
 * A line through values set one at a time. A value holds until the next one,
 * except in a ramp: two or more changes in one direction, no further apart
 * than `maxGap` beats, are joined by slopes. With a finite `maxGap` the
 * values are the steps of a compiled glide, whose first step lands one step
 * after the glide starts, so the slope starts that much before it.
 */
export function curveOf(sets: readonly Point[], end: number, maxGap = Infinity): Curve {
  const points: Point[] = [];
  const dots: Point[] = [];
  if (!sets.length) return { points, dots };
  const dir = (i: number) => (i >= 0 && i + 1 < sets.length ? Math.sign(sets[i + 1].value - sets[i].value) : 0);
  const close = (i: number) => i >= 0 && i + 1 < sets.length && sets[i + 1].beat - sets[i].beat <= maxGap + EPS;
  const pair = (i: number, j: number) => close(i) && close(j) && dir(i) !== 0 && dir(i) === dir(j);
  points.push(sets[0]);
  dots.push(sets[0]);
  for (let i = 0; i + 1 < sets.length; i++) {
    const a = sets[i];
    const b = sets[i + 1];
    if (!pair(i, i + 1) && !pair(i, i - 1)) {
      const leadIn = maxGap < Infinity && !close(i) && close(i + 1) && dir(i) !== 0 && dir(i) === dir(i + 1);
      const from = leadIn ? Math.max(a.beat, b.beat - (sets[i + 2].beat - b.beat)) : b.beat;
      points.push({ beat: from, value: a.value });
    }
    points.push(b);
    if (b.value !== a.value) dots.push(b);
  }
  const last = sets[sets.length - 1];
  if (end > last.beat) points.push({ beat: end, value: last.value });
  return { points, dots };
}

/** The velocity at each onset: the loudest note, when several start together. */
export function velocitySets(timeline: CompiledTrack['timeline']): Point[] {
  const at = new Map<number, number>();
  for (const n of timeline) at.set(n.time, Math.max(at.get(n.time) ?? 0, n.velocity));
  return [...at].map(([beat, value]) => ({ beat, value })).sort((a, b) => a.beat - b.beat);
}

/** Each controller's values by CC number; on one beat the last one wins. */
export function controlSets(controls: CompiledTrack['controls']): Map<number, Point[]> {
  const byCc = new Map<number, Map<number, number>>();
  for (const c of controls) {
    let at = byCc.get(c.cc);
    if (!at) byCc.set(c.cc, (at = new Map()));
    at.set(c.time, c.value);
  }
  return new Map(
    [...byCc]
      .sort((a, b) => a[0] - b[0])
      .map(([cc, at]) => [cc, [...at].map(([beat, value]) => ({ beat, value })).sort((a, b) => a.beat - b.beat)]),
  );
}

const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** What to call each CC on a track: its declared `controls:` names (inherited), else the usual one. */
export function controlNames(doc: unknown, path: readonly (string | number)[]): Map<number, string> {
  const names = new Map<number, string>();
  for (const [name, cc] of Object.entries(CC)) names.set(cc, name === 'vibratoRate' ? 'vibrato rate' : name);
  for (const [name, spec] of Object.entries(DEFAULT_CONTROLS)) names.set(spec.cc, name);
  let node = doc;
  for (let i = 0; isMap(node); i += 2) {
    if (isMap(node.controls)) {
      for (const [name, spec] of Object.entries(node.controls)) {
        const cc = typeof spec === 'number' ? spec : isMap(spec) ? spec.cc : undefined;
        if (typeof cc === 'number') names.set(cc, name.replace(/_/g, ' '));
      }
    }
    if (i + 1 >= path.length) break;
    const tracks = node.tracks;
    node = isMap(tracks) ? tracks[path[i + 1]] : undefined;
  }
  return names;
}

export interface TrackLane extends Curve {
  /** `velocity`, or `cc11`. */
  key: string;
  label: string;
  /** The lowest and highest value it takes. */
  low: number;
  high: number;
}

function lane(key: string, label: string, sets: Point[], end: number, maxGap?: number): TrackLane {
  let low = Infinity;
  let high = -Infinity;
  for (const s of sets) {
    low = Math.min(low, s.value);
    high = Math.max(high, s.value);
  }
  return { key, label, low, high, ...curveOf(sets, end, maxGap) };
}

/** The longest step of a compiled glide: core writes one per eighth note. */
const GLIDE_STEP = 0.5;

/**
 * The lanes of one track: only what changes over time. A control first sent
 * after the start counts as a change even when it keeps that one value.
 */
export function trackLanes(track: CompiledTrack, names: Map<number, string>, end: number): TrackLane[] {
  const lanes: TrackLane[] = [];
  const velocity = lane('velocity', 'velocity', velocitySets(track.timeline), end);
  if (velocity.high > velocity.low) lanes.push(velocity);
  for (const [cc, sets] of controlSets(track.controls)) {
    const l = lane(`cc${cc}`, names.get(cc) ?? `cc ${cc}`, sets, end, GLIDE_STEP);
    if (l.high > l.low || sets[0].beat > EPS) lanes.push(l);
  }
  return lanes;
}

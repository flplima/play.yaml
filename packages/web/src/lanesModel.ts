/**
 * lanesModel.ts: the curves of the timeline's lanes, worked out from a
 * compiled song. No DOM here: TimelineLanes.tsx draws them.
 */
import type { TempoEvent } from '@play.yaml/core';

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

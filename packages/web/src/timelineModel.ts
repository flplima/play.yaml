/**
 * timelineModel.ts: what the Editor tab's timeline draws, worked out from a
 * compiled song and the parsed score. No DOM here: Timeline.tsx draws it.
 */
import { compileDoc, removeKey, sectionSpans, setValue } from '@play.yaml/core';
import type { CompiledSong, SectionSpan, SourcePath, TextEdit, YamlSource } from '@play.yaml/core';
import { parseScore } from './parseScore';

/** Where each bar starts, in quarter-note beats. Bars are drawn equally wide. */
export interface BarMap {
  starts: number[];
  /** Where the last bar ends. */
  end: number;
}

/** Bars of one meter, enough to cover `lengthBeats` (one at least). */
export function uniformBars(lengthBeats: number, measureBeats: number): BarMap {
  const beats = measureBeats > 0 ? measureBeats : 4;
  const count = Math.max(1, Math.ceil(lengthBeats / beats - 1e-9));
  return { starts: Array.from({ length: count }, (_, i) => i * beats), end: count * beats };
}

/**
 * Whether the score may change meter: a second `measure:` or a meter string
 * like `"3/4"` past the first. Comments are left out. A yes costs a written
 * compile (300 ms for Boléro), so it only has to be right about the no.
 */
export function mayChangeMeter(text: string): boolean {
  const code = text.replace(/(^|\s)#.*$/gm, '');
  const meters = code.match(/\b\d+\/\d+\b/g)?.length ?? 0;
  const measures = code.match(/\bmeasure:\s*\S/g)?.length ?? 0;
  return meters > 1 || measures > 1;
}

/**
 * The bar lines of a written compile: the track with the most bars has them
 * all (numbered gaps included), and bars past it keep its last meter.
 */
export function writtenBars(doc: unknown, lengthBeats: number, measureBeats: number): BarMap | null {
  let written: CompiledSong;
  try {
    written = compileDoc(doc as never, { written: true });
  } catch {
    return null;
  }
  let longest = written.tracks[0]?.bars ?? [];
  for (const t of written.tracks) if ((t.bars?.length ?? 0) > longest.length) longest = t.bars!;
  if (!longest.length) return null;
  const starts = longest.map((b) => b.start);
  const last = longest[longest.length - 1];
  const beats = last.beats > 0 ? last.beats : measureBeats || 4;
  let end = last.start + last.beats;
  while (end < lengthBeats - 1e-9) {
    starts.push(end);
    end += beats;
  }
  return { starts, end };
}

/** The bar a beat falls in, 0-based, clamped to the map. */
export function barAt(map: BarMap, beat: number): number {
  const { starts } = map;
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= beat + 1e-9) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** A beat as a position in bars (2.5 is halfway through the third bar). */
export function barPosition(map: BarMap, beat: number): number {
  const i = barAt(map, beat);
  const start = map.starts[i];
  const end = i + 1 < map.starts.length ? map.starts[i + 1] : map.end;
  const f = end > start ? (beat - start) / (end - start) : 0;
  return i + Math.max(0, Math.min(1, f));
}

/** Where a bar begins, in beats (past the end: the end). */
export const barStart = (map: BarMap, bar: number): number =>
  bar < map.starts.length ? map.starts[Math.max(0, bar)] : map.end;

/** A `wait:` the timeline can drag: where it is written and what it holds. */
export interface WaitSpot {
  /** The path of the `wait` key itself. */
  path: SourcePath;
  value: number;
  /** Whether the key is written now (`wait: 0` is still written). */
  written: boolean;
}

export interface TrackRow {
  /** Stable for the row: its path in the document. */
  key: string;
  name: string;
  /** What selecting the row hands the inspector. */
  path: SourcePath;
  /** Nesting under parent tracks. */
  depth: number;
  /** Index in `song.tracks`, for its colour; null for a group with no `play:` of its own. */
  track: number | null;
  /** Compiled track names the row's mute and solo reach: its own and its children's. */
  names: string[];
  /** Runs of bars with sound, 0-based `[from, to)`. */
  spans: [number, number][];
  /** The wait a drag of the row writes, when there is one to write. */
  wait: WaitSpot | null;
}

const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Bars a track sounds in, merged into runs. */
export function soundingSpans(track: CompiledSong['tracks'][number], map: BarMap): [number, number][] {
  const count = map.starts.length;
  const used = new Uint8Array(count);
  for (const n of track.timeline) {
    const from = barAt(map, n.time);
    // A note that ends on a bar line does not reach into that bar.
    const to = barAt(map, Math.max(n.time, n.time + n.duration - 1e-6));
    for (let b = from; b <= to && b < count; b++) used[b] = 1;
  }
  const spans: [number, number][] = [];
  for (let b = 0; b < count; b++) {
    if (!used[b]) continue;
    const from = b;
    while (b < count && used[b]) b++;
    spans.push([from, b]);
  }
  return spans;
}

/**
 * A track's notes as the timeline's region preview draws them: `[from, to,
 * midi]` triples, `from` and `to` in bars (positions, as `barPosition`), in
 * time order. `low` and `high` are the lowest and highest MIDI notes.
 */
export interface NotePreview {
  notes: Float32Array;
  count: number;
  low: number;
  high: number;
}

export function notePreview(track: CompiledSong['tracks'][number], map: BarMap): NotePreview {
  const timeline = [...track.timeline].sort((a, b) => a.time - b.time);
  const notes = new Float32Array(timeline.length * 3);
  let low = 127;
  let high = 0;
  timeline.forEach((n, i) => {
    notes[i * 3] = barPosition(map, n.time);
    notes[i * 3 + 1] = barPosition(map, n.time + n.duration);
    notes[i * 3 + 2] = n.midi;
    low = Math.min(low, n.midi);
    high = Math.max(high, n.midi);
  });
  return timeline.length ? { notes, count: timeline.length, low, high } : { notes, count: 0, low: 60, high: 60 };
}

/**
 * The compiled tracks an audition of the track at `path` plays: its own and
 * its nested ones', as its row's mute and solo reach them. Empty when the
 * path is not a track of this score.
 */
export function auditionTracks(song: CompiledSong, text: string, path: SourcePath): string[] {
  let doc: unknown;
  try {
    doc = parseScore(text).doc;
  } catch {
    return [];
  }
  const map = uniformBars(song.lengthBeats, song.measureBeats);
  const key = path.join('\u0000');
  return trackRows(song, doc, map, sectionSpans(doc)).find((r) => r.key === key)?.names ?? [];
}

const waitSpot = (node: Record<string, unknown>, path: SourcePath): WaitSpot => ({
  path: [...path, 'wait'],
  value: typeof node.wait === 'number' ? node.wait : 0,
  written: Object.prototype.hasOwnProperty.call(node, 'wait'),
});

/**
 * One row per track, in the order the compiler walks them: the document (when
 * it plays itself), then its tracks, each followed by its nested ones. A track
 * with children but no `play:` gets a row too, so its children sit under it.
 */
export function trackRows(song: CompiledSong, doc: unknown, map: BarMap, sections: SectionSpan[]): TrackRow[] {
  const rows: TrackRow[] = [];
  const byName = new Map(song.tracks.map((t, i) => [t.name, i] as const));
  let next = 0; // the compiled track the next `play:` becomes
  const claim = (name: string): number | null => {
    if (song.tracks[next]?.name === name) return next++;
    return byName.get(name) ?? null; // out of step: fall back to the name
  };
  const spansOf = (i: number | null) => (i == null ? [] : soundingSpans(song.tracks[i], map));

  if (isMap(doc) && isMap(doc.sections)) {
    // Every track is declared at the top (or only in a section) and waits per section.
    for (const [i, t] of song.tracks.entries()) {
      const first = sections.find((s) => s.waited && s.parts.some((p) => p.track === t.name));
      const part = first?.parts.find((p) => p.track === t.name);
      const node = first && (doc.sections as Record<string, Record<string, unknown>>)[first.name]?.[t.name];
      const path = ['tracks', t.name];
      rows.push({
        key: path.join('\u0000'),
        name: t.name,
        path,
        depth: 0,
        track: i,
        names: [t.name],
        spans: spansOf(i),
        wait: part && isMap(node) ? waitSpot(node, ['sections', first!.name, t.name]) : null,
      });
    }
    return rows;
  }

  const visit = (node: Record<string, unknown>, name: string, path: SourcePath, depth: number): string[] => {
    const plays = node.play != null;
    const row: TrackRow | null =
      plays || (isMap(node.tracks) && path.length > 0)
        ? {
            key: path.join('\u0000'),
            name,
            path,
            depth,
            track: null,
            names: [],
            spans: [],
            wait: plays ? waitSpot(node, path) : null,
          }
        : null;
    if (row) {
      rows.push(row);
      if (plays) {
        row.track = claim(name);
        row.spans = spansOf(row.track);
        if (row.track != null) row.names.push(song.tracks[row.track].name);
      }
    }
    const names = row ? row.names : [];
    if (isMap(node.tracks)) {
      for (const [child, value] of Object.entries(node.tracks)) {
        if (!isMap(value)) continue;
        names.push(...visit(value, child, [...path, 'tracks', child], row ? depth + 1 : depth));
      }
    }
    return names;
  };
  if (isMap(doc)) visit(doc, typeof doc.title === 'string' && doc.title ? doc.title : 'main', [], 0);
  return rows;
}

/**
 * The edit that sets a wait. `wait: 0` takes the key out. Throws core's
 * `EditError` when the score would break.
 */
export function waitEdits(text: string, source: YamlSource, spot: WaitSpot, bars: number): TextEdit[] {
  const value = Math.max(0, Math.round(bars));
  if (value === 0) return spot.written ? removeKey(text, spot.path, { source }) : [];
  return setValue(text, spot.path, value, { source });
}

/** Mute and solo, by row key, as the names of the tracks to silence. Solo wins. */
export function silenced(rows: TrackRow[], muted: ReadonlySet<string>, soloed: ReadonlySet<string>): Set<string> {
  const solo = rows.filter((r) => soloed.has(r.key));
  if (solo.length) {
    const keep = new Set(solo.flatMap((r) => r.names));
    return new Set(rows.flatMap((r) => r.names).filter((n) => !keep.has(n)));
  }
  return new Set(rows.filter((r) => muted.has(r.key)).flatMap((r) => r.names));
}

/** Bar numbers every this many bars, so labels stay `minPx` apart. */
export function labelEvery(pxPerBar: number, minPx = 32): number {
  for (const k of [1, 2, 4, 5, 10, 20, 25, 50, 100, 200, 500]) if (k * pxPerBar >= minPx) return k;
  return 1000;
}

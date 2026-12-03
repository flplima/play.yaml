/**
 * inspect.ts: what the inspector shows for a track, worked out the way core's
 * song.ts compiles it. No DOM here: Inspector.tsx is the view.
 *
 * A track's props are its parent's, then the keys written on it, then its
 * `set:` line (song.ts `effectiveProps`). The document is the outermost
 * track, and it starts from the compiler defaults for tempo, measure, preset
 * and octave. Props still unset after the walk fall back where `parsePlay`
 * and `compileDoc` read them: velocity, gate and rubato through the worded
 * `dynamic:` and `articulation:`, the program through the preset, and so on.
 */
import {
  ARTICULATIONS, DEFAULT_GATE, DEFAULT_MEASURE, DEFAULT_OCTAVE, DEFAULT_PRESET, DEFAULT_SEED,
  DEFAULT_STRUM, DEFAULT_TEMPO, DEFAULT_VELOCITY, DRUM_CHANNEL, DYNAMICS, INHERITED,
  PRESET_PROGRAMS, SCALES, SYNTH_KIT, SYNTH_PRESETS, parseSet, presetProgram,
  sectionSpans,
} from '@play.yaml/core';
import type { CompiledSong, SetPatch, SourcePath } from '@play.yaml/core';
import { trackRows, uniformBars } from './timelineModel';

export type TrackPath = SourcePath;
export type InheritedKey = (typeof INHERITED)[number];

/** Where a value comes from: written on this track, on an ancestor, or nowhere. */
export type Origin = 'own' | 'default' | { from: TrackPath; name: string };

export interface EffectiveProp {
  key: InheritedKey;
  /** The value the compiler uses. Undefined: nothing is set and the compiler has no default. */
  value: unknown;
  origin: Origin;
  /**
   * How the value got there when it is not written as the key itself:
   * through a `set:` line, or worked out from another prop. `origin` then
   * says where that line or prop is written.
   */
  via?: 'set' | 'dynamic' | 'articulation' | 'preset' | 'kit';
  /** Shown instead of an undefined value: what the compiler does then. */
  note?: string;
}

export interface Inspection {
  props: EffectiveProp[];
  /** A `set:` line on the way that core refuses: it was skipped here. */
  problems: string[];
}

type Node = Record<string, unknown>;

const isMapping = (v: unknown): v is Node => !!v && typeof v === 'object' && !Array.isArray(v);
const has = (node: Node, key: string) => Object.prototype.hasOwnProperty.call(node, key);

/** What the inspector calls a track: "song" for the document, else its name. */
export function trackName(path: TrackPath): string {
  return path.length ? String(path[path.length - 1]) : 'song';
}

/**
 * The track nodes from the document down to `path`, with their paths. Undefined
 * when `path` is not `tracks, name` pairs, or a track on it is missing.
 */
export function trackChain(doc: unknown, path: TrackPath): { node: Node; path: TrackPath }[] | undefined {
  if (!isMapping(doc) || path.length % 2) return undefined;
  const chain = [{ node: doc, path: [] as TrackPath }];
  for (let i = 0; i < path.length; i += 2) {
    const tracks = chain[chain.length - 1].node.tracks;
    const name = String(path[i + 1]);
    if (path[i] !== 'tracks' || !isMapping(tracks) || !has(tracks, name)) return undefined;
    // `name:` with nothing under it is a track with no keys yet.
    const node = tracks[name] ?? {};
    if (!isMapping(node)) return undefined;
    chain.push({ node, path: path.slice(0, i + 2) });
  }
  return chain;
}

/** Every track of the document, depth first in written order, the document first. */
export function listTracks(doc: unknown): { path: TrackPath; name: string; depth: number }[] {
  const out: { path: TrackPath; name: string; depth: number }[] = [];
  const visit = (node: unknown, path: TrackPath) => {
    if (!isMapping(node)) return;
    out.push({ path, name: trackName(path), depth: path.length / 2 });
    if (!isMapping(node.tracks)) return;
    for (const [name, child] of Object.entries(node.tracks)) {
      if (child == null || isMapping(child)) visit(child ?? {}, [...path, 'tracks', name]);
    }
  };
  visit(doc, []);
  return out;
}

/** song.ts `patchProps`: the static half of a `set:` patch. Returns the keys it wrote. */
function applyPatch(props: Node, patch: SetPatch): string[] {
  const wrote: string[] = [];
  const put = (key: string, value: unknown) => {
    props[key] = value;
    wrote.push(key);
  };
  if (patch.scale) put('scale', patch.scale);
  if (patch.octave !== undefined) put('octave', patch.octave);
  if (patch.octaveDelta) put('octave', ((props.octave as number) ?? DEFAULT_OCTAVE) + patch.octaveDelta);
  if (patch.velocity !== undefined) put('velocity', patch.velocity);
  if (patch.velocityDelta) put('velocity', ((props.velocity as number) ?? DEFAULT_VELOCITY) + patch.velocityDelta);
  if (patch.tempo?.bpm !== undefined) put('tempo', patch.tempo.bpm);
  else if (patch.tempo?.scale !== undefined) put('tempo', ((props.tempo as number) ?? DEFAULT_TEMPO) * patch.tempo.scale);
  if (patch.measure !== undefined) put('measure', patch.measure);
  if (patch.gate !== undefined) put('gate', patch.gate);
  if (patch.strum !== undefined) put('strum', patch.strum);
  if (patch.voices !== undefined) put('voices', patch.voices);
  if (patch.strumTail !== undefined) put('strumTail', patch.strumTail);
  if (patch.rubato !== undefined) put('rubato', patch.rubato);
  if (patch.pedal !== undefined) put('pedal', patch.pedal);
  if (patch.seed !== undefined) put('seed', patch.seed);
  if (patch.chance !== undefined) put('chance', patch.chance);
  if (patch.humanize !== undefined) put('humanize', patch.humanize ?? undefined);
  return wrote;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Every prop a child track inherits (core's `INHERITED`, in its order) as the
 * track at `path` compiles it. Undefined when there is no track at `path`.
 */
export function effectiveProps(doc: unknown, path: TrackPath): Inspection | undefined {
  const chain = trackChain(doc, path);
  if (!chain) return undefined;
  const last = chain.length - 1;
  const props: Node = {
    tempo: DEFAULT_TEMPO,
    measure: DEFAULT_MEASURE,
    preset: DEFAULT_PRESET,
    octave: DEFAULT_OCTAVE,
  };
  /** Where each prop was last written: an index into `chain`, and whether by `set:`. */
  const from = new Map<string, { at: number; set: boolean }>();
  const problems: string[] = [];

  chain.forEach(({ node, path: here }, at) => {
    for (const key of INHERITED) {
      if (node[key] !== undefined) {
        props[key] = node[key];
        from.set(key, { at, set: false });
      }
    }
    if (node.set === undefined) return;
    try {
      const patch = parseSet(node.set as string | string[], props.controls as Parameters<typeof parseSet>[1]);
      for (const key of applyPatch(props, patch)) from.set(key, { at, set: true });
    } catch (error) {
      problems.push(`${trackName(here)}: set: ${message(error)}`);
    }
  });

  const originOf = (at: number): Origin =>
    at === last ? 'own' : { from: chain[at].path, name: trackName(chain[at].path) };

  // The worded forms, read the way parsePlay reads them: one patch of
  // "dynamic, articulation", so a later word wins.
  const wordOf = (key: 'dynamic' | 'articulation'): SetPatch => {
    if (props[key] == null || props[key] === '') return {};
    try {
      return parseSet(String(props[key]));
    } catch {
      return {};
    }
  };
  const dynamic = wordOf('dynamic');
  const articulation = wordOf('articulation');
  const worded = (field: 'velocity' | 'gate' | 'rubato') =>
    articulation[field] !== undefined ? { value: articulation[field], by: 'articulation' as const }
      : dynamic[field] !== undefined ? { value: dynamic[field], by: 'dynamic' as const }
      : undefined;

  const out: EffectiveProp[] = INHERITED.map((key) => {
    const where = from.get(key);
    const written: EffectiveProp | undefined = where && {
      key,
      value: props[key],
      origin: originOf(where.at),
      ...(where.set ? { via: 'set' as const } : {}),
    };
    // A key written with nothing (`tempo:`) reads as null, and the compiler's
    // `??` falls through to the default as if it were not there.
    if (written && written.value != null) return written;
    const fallback = fallbackOf(key, props, worded, from, originOf);
    return written ? { ...fallback, origin: written.origin, via: written.via } : fallback;
  });
  return { props: out, problems };
}

function fallbackOf(
  key: InheritedKey,
  props: Node,
  worded: (field: 'velocity' | 'gate' | 'rubato') => { value: unknown; by: 'dynamic' | 'articulation' } | undefined,
  from: Map<string, { at: number; set: boolean }>,
  originOf: (at: number) => Origin,
): EffectiveProp {
  const through = (value: unknown, by: 'dynamic' | 'articulation' | 'preset' | 'kit'): EffectiveProp => {
    const where = from.get(by);
    return { key, value, origin: where ? originOf(where.at) : 'default', via: by };
  };
  const plain = (value: unknown, note?: string): EffectiveProp =>
    ({ key, value, origin: 'default', ...(note ? { note } : {}) });
  const kit = props.kit != null;
  switch (key) {
    case 'tempo': return plain(DEFAULT_TEMPO);
    case 'measure': return plain(DEFAULT_MEASURE);
    case 'preset': return plain(DEFAULT_PRESET);
    case 'octave': return plain(DEFAULT_OCTAVE);
    case 'scale': return plain('c major');
    case 'transpose': return plain(0);
    case 'velocity':
    case 'gate':
    case 'rubato': {
      const w = worded(key);
      if (w) return through(w.value, w.by);
      return plain(key === 'velocity' ? DEFAULT_VELOCITY : key === 'gate' ? DEFAULT_GATE : 0);
    }
    case 'channel':
      return kit ? through(DRUM_CHANNEL, 'kit') : plain(undefined, 'auto');
    case 'program': {
      if (kit) return { ...through(undefined, 'kit'), note: 'none' };
      const program = presetProgram(String(props.preset ?? DEFAULT_PRESET));
      return program === undefined ? { ...through(undefined, 'preset'), note: 'none' } : through(program, 'preset');
    }
    case 'strum': return plain(DEFAULT_STRUM);
    case 'voices': return plain(0, 'no limit');
    case 'strumTail': return plain(undefined, 'auto');
    case 'seed': return plain(DEFAULT_SEED);
    case 'chance': return plain(1);
    case 'humanize': return plain(undefined, 'off');
    default: return plain(undefined, 'none');
  }
}

/** "song", "hands", "default", "set", "song, by dynamic"; empty for the track's own key. */
export function originText(p: EffectiveProp): string {
  const where = p.origin === 'own' ? '' : p.origin === 'default' ? 'default' : p.origin.name;
  if (!p.via) return where;
  return where ? `${where}, by ${p.via}` : `by ${p.via}`;
}

/** What a knob or a fader can do with a numeric prop. */
export interface Control {
  /** The number the compiler uses; undefined when there is none (humanize off). */
  value: number | undefined;
  /** Written as the key on this track, so it can be reset to the inherited value. */
  own: boolean;
  /** Why turning it would not work: the track's `set:` line wins, or the value is not one number. */
  locked: string | undefined;
}

export function controlOf(p: EffectiveProp): Control {
  const value = typeof p.value === 'number' ? p.value : undefined;
  const locked = p.origin === 'own' && p.via === 'set' ? "This track's set: line decides it"
    : p.value != null && value === undefined ? `Written as ${formatValue(p.value)}: edit it in the Code tab`
    : undefined;
  return { value, own: p.origin === 'own' && !p.via, locked };
}

/** A track as the timeline has it: its colour and the compiled tracks mute and solo silence. */
export interface TrackLook {
  path: TrackPath;
  name: string;
  /** Index in `song.tracks`, for `trackColor`; null when it plays nothing itself. */
  track: number | null;
  names: string[];
}

/** The timeline's rows by their key (the path joined by NUL), in its order. */
export function trackLooks(song: CompiledSong | null | undefined, doc: unknown): Map<string, TrackLook> {
  // No compile yet, or a text that does not parse to a score right now.
  if (!song || !isMapping(doc)) return new Map();
  const rows = trackRows(song, doc, uniformBars(song.lengthBeats, song.measureBeats), sectionSpans(doc as never));
  return new Map(rows.map((r) => [r.key, { path: r.path, name: r.name, track: r.track, names: r.names }]));
}

/** Props used now and then: the inspector folds them under "more". */
export const RARE_PROPS: ReadonlySet<InheritedKey> = new Set<InheritedKey>([
  'release', 'controls', 'strum', 'voices', 'strumTail', 'pedal', 'seed', 'chance', 'humanize',
  'velocityRange', 'transpose', 'program', 'channel',
]);

/** Words or names a text prop takes, where core has a list. */
export function knownValues(key: InheritedKey, current?: unknown): string[] | undefined {
  switch (key) {
    case 'preset': return [...new Set([...Object.keys(PRESET_PROGRAMS), ...Object.keys(SYNTH_PRESETS)])].sort();
    case 'dynamic': return Object.keys(DYNAMICS);
    case 'articulation': return Object.keys(ARTICULATIONS);
    case 'kit': return [...new Set([SYNTH_KIT, 'acoustic', 'percussion'])];
    case 'scale': {
      const root = String(current ?? 'c major').trim().split(/\s+/)[0] || 'c';
      return Object.keys(SCALES).map((name) => `${root} ${name}`);
    }
    case 'measure': return ['4/4', '3/4', '2/4', '6/8', '5/4', '7/8', '12/8'];
    default: return undefined;
  }
}

/** Props written as text, edited in a text field. */
export const TEXT_PROPS: ReadonlySet<InheritedKey> = new Set<InheritedKey>([
  'preset', 'scale', 'kit', 'articulation', 'dynamic', 'measure',
]);

/** A value as the inspector prints it. */
export function formatValue(value: unknown): string {
  if (value === undefined) return '';
  if (value === null) return 'off';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  const text = JSON.stringify(value);
  return text
    .replace(/"([A-Za-z_][\w-]*)":/g, '$1: ')
    .replace(/,/g, ', ')
    .replace(/^\{/, '{ ')
    .replace(/\}$/, ' }');
}

/** The value written as `key` on the track at `path`, if any. */
export function ownValue(doc: unknown, path: TrackPath, key: string): { present: boolean; value: unknown } {
  const chain = trackChain(doc, path);
  const node = chain?.[chain.length - 1].node;
  return node && has(node, key) ? { present: true, value: node[key] } : { present: false, value: undefined };
}

/** Whether two values read the same. */
export function sameValue(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Whether `next` is a new score rather than an edit of `prev`: the text the
 * two share at the start and at the end covers less than half of the longer
 * one. An edit, by hand or from the inspector, changes one place and keeps the
 * rest; opening another score keeps next to nothing.
 */
export function isNewScore(prev: string, next: string): boolean {
  if (prev === next) return false;
  const n = Math.min(prev.length, next.length);
  let start = 0;
  while (start < n && prev.charCodeAt(start) === next.charCodeAt(start)) start++;
  let end = 0;
  while (end < n - start && prev.charCodeAt(prev.length - 1 - end) === next.charCodeAt(next.length - 1 - end)) end++;
  return (start + end) * 2 < Math.max(prev.length, next.length);
}

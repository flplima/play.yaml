/**
 * scrubValue.ts: which numbers of a score can be dragged, and what a drag or a
 * key press makes of them. No DOM here: scrub.ts is the editor half.
 */
import { DIRECTIVE_PROPS, setValue } from '@play.yaml/core';
import type { SourcePath, YamlSource } from '@play.yaml/core';

export interface NumberSpec {
  /** Left out where the compiler has no bound. */
  min?: number;
  max?: number;
  /** One step of a drag or a key press. */
  step: number;
  integer?: boolean;
  /** Pixels of drag per step. */
  px: number;
}

/**
 * The numeric props a track takes, with the bounds the compiler holds them to
 * (core's song.ts, set.ts and exporter.ts).
 */
const TRACK_NUMBERS: Record<string, NumberSpec> = {
  tempo: { min: 1, step: 1, px: 4 }, // the MIDI export floors it at 1
  velocity: { min: 1, max: 127, step: 1, integer: true, px: 3 },
  velocityRange: { min: 0, max: 127, step: 1, integer: true, px: 3 },
  gate: { min: 0, step: 0.01, px: 4 }, // a note can't be shorter than nothing
  rubato: { min: 0, max: 1, step: 0.05, px: 8 },
  humanize: { min: 0, step: 0.05, px: 8 }, // 0 or less is off
  chance: { min: 0, max: 1, step: 0.05, px: 8 },
  strum: { step: 0.005, px: 4 },
  strumTail: { step: 0.01, px: 4 },
  release: { min: 0, step: 0.05, px: 6 },
  octave: { step: 1, integer: true, px: 16 },
  transpose: { step: 1, integer: true, px: 8 },
  voices: { min: 0, step: 1, integer: true, px: 16 },
  channel: { min: 1, max: 16, step: 1, integer: true, px: 12 },
  program: { min: 0, max: 127, step: 1, integer: true, px: 4 },
  seed: { step: 1, integer: true, px: 8 },
  wait: { min: 0, step: 1, integer: true, px: 12 },
};

/** The two numbers of `humanize: { time, velocity }`. */
const HUMANIZE_NUMBERS: Record<string, NumberSpec> = {
  time: { step: 0.005, px: 4 },
  velocity: { step: 1, integer: true, px: 6 },
};

/** A section's own numbers: `loop: 2` plays it twice. */
const SECTION_NUMBERS: Record<string, NumberSpec> = {
  loop: { min: 0, step: 1, integer: true, px: 16 },
  wait: TRACK_NUMBERS.wait,
};

/** What a track inside a section may set. */
const SECTION_TRACK_KEYS = new Set<string>([...DIRECTIVE_PROPS, 'wait']);

const own = (table: Record<string, NumberSpec>, key: string): NumberSpec | undefined =>
  Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined;

/**
 * The spec of the number at `path`, when it is a numeric prop of the document,
 * a track (nested or not), a section or a track in a section.
 */
export function numberSpec(path: SourcePath): NumberSpec | undefined {
  const keys = path.map(String);
  if (keys[0] === 'sections') {
    if (keys.length === 3) return own(SECTION_NUMBERS, keys[2]);
    if (keys.length === 4) return SECTION_TRACK_KEYS.has(keys[3]) ? own(TRACK_NUMBERS, keys[3]) : undefined;
    if (keys.length === 5 && keys[3] === 'humanize') return own(HUMANIZE_NUMBERS, keys[4]);
    return undefined;
  }
  let i = 0;
  while (keys[i] === 'tracks' && keys.length > i + 2) i += 2;
  if (keys.length === i + 1) return own(TRACK_NUMBERS, keys[i]);
  if (keys.length === i + 2 && keys[i] === 'humanize') return own(HUMANIZE_NUMBERS, keys[i + 1]);
  return undefined;
}

/** A number written in the text that can be scrubbed. */
export interface ScrubTarget {
  path: (string | number)[];
  spec: NumberSpec;
  from: number;
  to: number;
  value: number;
}

/** A plain number as core's YAML reader takes it: unquoted, no exponent. */
const PLAIN_NUMBER = /^-?(\d+|\d*\.\d+)$/;

/**
 * Every scrubbable number of a parsed score, in text order. Lists are never
 * entered, so nothing in a `play:` is one; and a number `setValue` refuses (an
 * anchor an alias repeats, or an alias) is left out.
 */
export function findTargets(source: YamlSource): ScrubTarget[] {
  const out: ScrubTarget[] = [];
  const seen = new Set<object>();
  const visit = (node: unknown, path: (string | number)[]): void => {
    if (!node || typeof node !== 'object' || Array.isArray(node) || seen.has(node)) return;
    seen.add(node);
    for (const [key, child] of Object.entries(node)) {
      const here = [...path, key];
      if (typeof child !== 'number') {
        visit(child, here);
        continue;
      }
      const spec = numberSpec(here);
      const range = spec && source.valueIn(node, key);
      if (!spec || !range) continue;
      const from = range.start.offset;
      const to = range.end.offset;
      if (!PLAIN_NUMBER.test(source.text.slice(from, to))) continue;
      try {
        setValue(source.text, here, child, { source, verify: false });
      } catch {
        continue;
      }
      out.push({ path: here, spec, from, to, value: child });
    }
  };
  visit(source.doc, []);
  return out.sort((a, b) => a.from - b.from);
}

export interface Modifiers {
  /** ×10 */
  shift?: boolean;
  /** ÷10 */
  alt?: boolean;
}

/** Six decimals at most: no float noise, and nothing small enough to print as `1e-7`. */
const tidy = (n: number) => Math.round(n * 1e6) / 1e6 || 0;

/** The step under the held modifiers. A whole-number prop never steps by less than 1. */
export function stepSize(spec: NumberSpec, mods: Modifiers = {}): number {
  const step = tidy(spec.step * (mods.shift ? 10 : 1) / (mods.alt ? 10 : 1));
  return spec.integer ? Math.max(1, Math.round(step)) : step;
}

/**
 * `start` moved by `steps` steps and kept inside the prop's bounds. No steps is
 * no change, even for a value written outside them.
 */
export function stepValue(start: number, steps: number, spec: NumberSpec, mods: Modifiers = {}): number {
  if (!steps) return start;
  const value = tidy(start + steps * stepSize(spec, mods));
  return Math.min(spec.max ?? Infinity, Math.max(spec.min ?? -Infinity, value));
}

/** The value after dragging `dx` pixels from where the drag began. */
export function dragValue(start: number, dx: number, spec: NumberSpec, mods: Modifiers = {}): number {
  return stepValue(start, Math.round(dx / spec.px), spec, mods);
}

/**
 * Where a cursor goes when the number at `from`–`to` is rewritten `length` long:
 * the same place inside it, its end stays its end, and text after it moves along.
 */
export function mapCursor(pos: number, from: number, to: number, length: number): number {
  if (pos <= from) return pos;
  if (pos >= to) return pos + length - (to - from);
  return from + Math.min(pos - from, length);
}

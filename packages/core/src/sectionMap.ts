/**
 * sectionMap.ts: where each section of a `sections:` score plays, in bars.
 * A compiled song no longer knows its sections, so a timeline asks here.
 * The bars are placed the way `expandSections` (song.ts) places them.
 */
import { playMeasureEntries } from './song';
import type { PlayInput } from './song';
import { duplicateKey, EditError, removeKey, reorderKeys } from './edit';
import type { TextEdit } from './edit';
import { MAX_TRACK_BARS } from './limits';
import { parseYaml } from './yaml';

/** One part of a section pass: a track and the bar it enters on. */
export interface SectionPart {
  track: string;
  /** 0-based bar of the song where the part enters, after every wait. */
  startBar: number;
  /** The part's own `wait:` as written (0 when it has none). */
  wait: number;
}

/** One pass of a section over the song's bars. */
export interface SectionSpan {
  name: string;
  /** 0-based bar of the song where the pass starts (before its waits). */
  startBar: number;
  /** How many bars the pass lasts, its waits included. */
  bars: number;
  /** 0 for the first pass; `loop: 3` gives passes 0, 1 and 2. */
  pass: number;
  /** Whether this pass's waits are played (only a section's first pass, or the tail's waited pass). */
  waited: boolean;
  /** Part of the tail that loops forever. */
  forever: boolean;
  /** The pass the forever loop jumps back to: the song's `loopStartBeats` is its start. */
  loopStart: boolean;
  parts: SectionPart[];
}

/** Keys of a section that are not tracks. */
const SECTION_KEYS = new Set(['loop', 'wait']);

const isMap = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/** A wait as expandSections reads it: a number, floored at 0. Anything else counts as none. */
const waitOf = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(MAX_TRACK_BARS, Math.max(0, value)) : 0;

/** Bars a play list spans, numbered bars included (song.ts `measureSpan`). */
function measureSpan(play: unknown): number {
  if (play == null) return 0;
  let span = 0;
  try {
    for (const entry of playMeasureEntries(play as PlayInput)) span = Math.max(span, entry.index + 1);
  } catch {
    return 0; // a play list the compiler would refuse anyway
  }
  return span;
}

/**
 * Every pass of every section in a parsed score, in playing order. Empty when
 * the score has no `sections:`. Never throws: a score that does not compile
 * still gets the spans that can be read from it.
 */
export function sectionSpans(doc: unknown): SectionSpan[] {
  if (!isMap(doc) || !isMap(doc.sections)) return [];
  const spans: SectionSpan[] = [];
  let cursor = 0;
  /** A play list is measured once, however many passes play it. */
  const lengths = new Map<unknown, number>();
  const lengthOf = (play: unknown): number => {
    let length = lengths.get(play);
    if (length === undefined) lengths.set(play, (length = measureSpan(play)));
    return length;
  };

  const emit = (name: string, section: Record<string, unknown>, withWaits: boolean, pass: number, forever: boolean) => {
    const sectionWait = withWaits ? waitOf(section.wait) : 0;
    const parts: SectionPart[] = [];
    let length = 0;
    for (const [track, node] of Object.entries(section)) {
      if (SECTION_KEYS.has(track) || !isMap(node)) continue;
      const own = waitOf(node.wait);
      const wait = sectionWait + (withWaits ? own : 0);
      length = Math.max(length, wait + lengthOf(node.play));
      parts.push({ track, startBar: cursor + wait, wait: own });
    }
    spans.push({ name, startBar: cursor, bars: length, pass, waited: withWaits, forever, loopStart: false, parts });
    cursor += length;
  };

  const cycle: [string, Record<string, unknown>][] = [];
  for (const [name, raw] of Object.entries(doc.sections)) {
    const section = isMap(raw) ? raw : {};
    const loop = section.loop ?? true;
    if (loop === true) {
      cycle.push([name, section]);
      continue;
    }
    if (cycle.length) break; // the compiler refuses a section after the forever tail
    const times = loop === false ? 1 : typeof loop === 'number' ? Math.max(0, Math.floor(loop)) : 1;
    // A score past the limit won't compile: stop listing passes there.
    for (let pass = 0; pass < times && spans.length < MAX_TRACK_BARS; pass++) {
      emit(name, section, pass === 0, pass, false);
    }
  }
  if (cycle.length) {
    // Waits in the tail play once, in a pass of their own before the loop point.
    const hasWaits = cycle.some(([, section]) =>
      waitOf(section.wait) > 0 ||
      Object.entries(section).some(([key, node]) => !SECTION_KEYS.has(key) && isMap(node) && waitOf(node.wait) > 0));
    if (hasWaits) for (const [name, section] of cycle) emit(name, section, true, 0, false);
    const first = spans.length;
    for (const [name, section] of cycle) emit(name, section, !hasWaits, hasWaits ? 1 : 0, true);
    if (spans[first]) spans[first].loopStart = true;
  }
  return spans;
}

// ── rearranging the form ─────────────────────────────────────────────────

/** A change to the song form: the edits to make, and a line that says what they do. */
export interface FormChange {
  edits: TextEdit[];
  message: string;
}

/** The section names of a score, in the order they are written (and play). */
export function sectionOrder(doc: unknown): string[] {
  return isMap(doc) && isMap(doc.sections) ? Object.keys(doc.sections) : [];
}

const own = (map: object, key: string) => Object.prototype.hasOwnProperty.call(map, key);

const loopsForever = (section: unknown) => (isMap(section) ? section.loop ?? true : true) === true;

function sectionsOf(text: string): Record<string, unknown> {
  const doc = parseYaml(text);
  if (!isMap(doc) || !isMap(doc.sections)) throw new EditError('this score has no sections');
  return doc.sections;
}

/**
 * Move section `name` so it comes `index`-th in the form (0 = first).
 * Refused when that would put a section that plays a set number of times
 * after the forever-looping tail, which the compiler refuses too.
 */
export function moveSection(text: string, name: string, index: number): FormChange {
  const sections = sectionsOf(text);
  const names = Object.keys(sections);
  if (!names.includes(name)) throw new EditError(`there is no section "${name}"`);
  const others = names.filter((n) => n !== name);
  const at = Math.max(0, Math.min(others.length, Math.round(index)));
  const order = [...others.slice(0, at), name, ...others.slice(at)];
  if (order.join('\u0000') === names.join('\u0000')) return { edits: [], message: `${name} stays where it was` };
  const firstForever = order.findIndex((n) => loopsForever(sections[n]));
  if (firstForever >= 0 && order.slice(firstForever).some((n) => !loopsForever(sections[n]))) {
    throw new EditError(`${name} can't go there: the sections that loop forever must come last`);
  }
  const edits = reorderKeys(text, ['sections'], order);
  const message = at === 0 ? `moved ${name} to the start` : `moved ${name} after ${order[at - 1]}`;
  return { edits, message };
}

/** Copy section `name` right after itself, as `name-2` (or the next free number). */
export function duplicateSection(text: string, name: string): FormChange {
  const sections = sectionsOf(text);
  if (!own(sections, name)) throw new EditError(`there is no section "${name}"`);
  const base = name.replace(/-\d+$/, '');
  let n = 2;
  while (own(sections, `${base}-${n}`)) n++;
  const copy = `${base}-${n}`;
  return { edits: duplicateKey(text, ['sections', name], copy), message: `duplicated ${name} as ${copy}` };
}

/** Remove section `name` from the form. The last section left can't go. */
export function deleteSection(text: string, name: string): FormChange {
  const sections = sectionsOf(text);
  if (!own(sections, name)) throw new EditError(`there is no section "${name}"`);
  if (Object.keys(sections).length === 1) throw new EditError(`${name} is the only section left`);
  return { edits: removeKey(text, ['sections', name]), message: `deleted ${name}` };
}

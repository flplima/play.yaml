/**
 * noteEdit.ts: the token logic behind the Notes panel. One measure string is
 * read into leaves (the tokens that take time: notes, rests, holds and
 * whatever else, at their beats in the bar), and each edit rewrites one or
 * two leaves of that string, leaving every other character alone.
 *
 * Only plain note names (`c`, `eb3`, `f#^`, `_d`), rests and holds are edited
 * here. Chords, degrees, drum hits and anything else stay as written: the
 * panel shows them read-only.
 */
import {
  HOLD, REST, divideByWeight, isMarkToken, isRestToken, noteToMidi, peelSuffix, tokenSpans,
} from '@play.yaml/core';
import type { TextEdit } from '@play.yaml/core';

/** A token that takes time in the bar. */
export interface BarLeaf {
  /** Its characters in the measure string. */
  from: number;
  to: number;
  /** When it plays, in beats from the start of the bar. */
  start: number;
  end: number;
  /** 'other' is anything this panel does not edit: chords, degrees, drum hits. */
  kind: 'note' | 'rest' | 'hold' | 'other';
  text: string;
  core: string;
  marks: string;
}

/** `_c`, `eb3`, `f#^`, `g-`: a leading `_` per octave down, letter, accidental, octave, modifiers. */
const NOTE = /^(_*)([a-g])(#{1,2}|b{1,2})?(-?\d)?([+^-]*)$/;

/** Is this core (suffix peeled) a plain note name the panel can edit? */
export function isNoteName(core: string): boolean {
  return core !== HOLD && NOTE.test(core);
}

function kindOf(token: string): BarLeaf['kind'] {
  if (isRestToken(token)) return 'rest';
  const { core } = peelSuffix(token);
  if (core === HOLD) return 'hold';
  return isNoteName(core) ? 'note' : 'other';
}

/** The leaves of a measure string in time order, `{}` groups subdivided. */
export function barLeaves(measure: string, beats: number): BarLeaf[] {
  const out: BarLeaf[] = [];
  const walk = (text: string, offset: number, start: number, span: number) => {
    const tokens = tokenSpans(text).filter((t) => !isMarkToken(t.text));
    const slots = divideByWeight(tokens.map((t) => t.text), span);
    tokens.forEach((tok, i) => {
      const s = start + slots[i].offset;
      const { core, marks } = peelSuffix(tok.text);
      if (core.startsWith('{') && core.endsWith('}')) {
        walk(core.slice(1, -1), offset + tok.from + 1, s, slots[i].span);
        return;
      }
      out.push({
        from: offset + tok.from, to: offset + tok.to, start: s, end: s + slots[i].span,
        kind: kindOf(tok.text), text: tok.text, core, marks,
      });
    });
  };
  walk(measure, 0, 0, beats);
  return out;
}

/** A sounding note as the panel draws it: a note leaf with its holds, or a hold carried in from the last bar. */
export interface BarBlock {
  /** The leaf that strikes it (the first hold, for a carried note). */
  leaf: number;
  start: number;
  end: number;
  /** A note carried over the barline: it belongs to the bar before. */
  carried: boolean;
}

/** Note leaves joined with the holds after them; leading holds are the note carried from the bar before. */
export function barBlocks(leaves: BarLeaf[]): BarBlock[] {
  const out: BarBlock[] = [];
  let open: BarBlock | null = null;
  let struck = false;
  leaves.forEach((leaf, i) => {
    if (leaf.kind === 'hold') {
      if (open) open.end = leaf.end;
      else if (!struck) {
        open = { leaf: i, start: leaf.start, end: leaf.end, carried: true };
        out.push(open);
      }
      return;
    }
    struck = true;
    if (leaf.kind === 'rest') open = null;
    else {
      open = { leaf: i, start: leaf.start, end: leaf.end, carried: false };
      out.push(open);
    }
  });
  return out;
}

/** The pitch a note name is written at, in the octave-4 frame when it names no octave. */
export function writtenMidi(core: string): number | null {
  const m = NOTE.exec(core);
  if (!m) return null;
  const midi = noteToMidi(m[2] + (m[3] ?? '') + (m[4] ?? '') + m[5], 4);
  return midi == null ? null : midi - 12 * m[1].length;
}

/** Does the note name spell out its octave (`e5`), rather than take the track's (`e`, `e^`)? */
export function namesOctave(core: string): boolean {
  const m = NOTE.exec(core);
  return !!m && m[4] !== undefined;
}

const SHARPS = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];
const FLATS = ['c', 'db', 'd', 'eb', 'e', 'f', 'gb', 'g', 'ab', 'a', 'bb', 'b'];

/** How a new note is written: with its octave (`e5`) or the track's (`e`, `e^`), sharps or flats. */
export interface Spelling {
  explicit: boolean;
  flats?: boolean;
}

/**
 * Spell a written pitch: `e5` when explicit, else the letter in the track's
 * octave with `^`/`-` for each octave above or below it (60–71 is the frame).
 */
export function spellNote(written: number, how: Spelling): string {
  const pc = ((written % 12) + 12) % 12;
  const name = (how.flats ? FLATS : SHARPS)[pc];
  const octave = Math.floor(written / 12) - 1;
  if (how.explicit) return name + octave;
  const shift = octave - 4;
  return name + (shift > 0 ? '^'.repeat(shift) : '-'.repeat(-shift));
}

/** The suffix marks that weigh a slot (`:` and `.`), the ones a rest keeps. */
const weights = (marks: string) => marks.replace(/[^:.]/g, '');

const replaceAt = (s: string, from: number, to: number, insert: string) => s.slice(0, from) + insert + s.slice(to);

/** Move the note at leaf `i` by `semitones`, keeping its spelling style. Null when it can't. */
export function transposeLeaf(measure: string, leaves: BarLeaf[], i: number, semitones: number): string | null {
  const leaf = leaves[i];
  if (leaf?.kind !== 'note') return null;
  const written = writtenMidi(leaf.core);
  if (written == null) return null;
  const target = written + semitones;
  if (target < 0 || target > 127) return null;
  const accidental = NOTE.exec(leaf.core)![3] ?? '';
  const core = spellNote(target, { explicit: namesOctave(leaf.core), flats: accidental.startsWith('b') });
  return replaceAt(measure, leaf.from, leaf.to, core + leaf.marks);
}

/** Turn the note at leaf `i` into a rest, with the holds that prolong it in this bar. */
export function restLeaf(measure: string, leaves: BarLeaf[], i: number): string | null {
  if (leaves[i]?.kind !== 'note') return null;
  let end = i + 1;
  while (end < leaves.length && leaves[end].kind === 'hold') end++;
  let out = measure;
  for (let j = end - 1; j >= i; j--) out = replaceAt(out, leaves[j].from, leaves[j].to, REST + weights(leaves[j].marks));
  return out;
}

/** Put a note (a spelled core, `e5`) where the rest at leaf `i` is. */
export function fillRest(measure: string, leaves: BarLeaf[], i: number, core: string): string | null {
  const leaf = leaves[i];
  if (leaf?.kind !== 'rest' || !isNoteName(core)) return null;
  return replaceAt(measure, leaf.from, leaf.to, core + weights(leaf.marks));
}

/**
 * Split the note at leaf `i` in two: `g _` → `g g` when a hold follows it,
 * else `c` → `{c c}`. Null for a note with accents or rolls, where the
 * split would have to choose which half keeps them.
 */
export function splitLeaf(measure: string, leaves: BarLeaf[], i: number): string | null {
  const leaf = leaves[i];
  if (leaf?.kind !== 'note') return null;
  const next = leaves[i + 1];
  if (next?.kind === 'hold') return replaceAt(measure, next.from, next.to, leaf.core + next.marks);
  if (weights(leaf.marks) !== leaf.marks) return null;
  return replaceAt(measure, leaf.from, leaf.to, `{${leaf.core} ${leaf.core}}${leaf.marks}`);
}

/** Join the note at leaf `i` with the note after it (past its holds): that one becomes a hold. */
export function joinLeaf(measure: string, leaves: BarLeaf[], i: number): string | null {
  if (leaves[i]?.kind !== 'note') return null;
  let j = i + 1;
  while (j < leaves.length && leaves[j].kind === 'hold') j++;
  const next = leaves[j];
  if (next?.kind !== 'note') return null;
  return replaceAt(measure, next.from, next.to, HOLD + weights(next.marks));
}

/**
 * The edit that puts `measure` where the old one sits in the text, [from, to).
 * A bar written as a plain YAML scalar (`- c d e`, `play: c d`) gets quotes
 * once it holds `{`, `[` or `:` (as the format asks), or starts with what YAML
 * would read otherwise (`~`, `*`, `&`…).
 */
export function measureEdit(text: string, from: number, to: number, measure: string): TextEdit {
  const before = text[from - 1];
  const quoted = before === '"' || before === "'";
  const lineStart = text.lastIndexOf('\n', from - 1) + 1;
  const lead = text.slice(lineStart, from);
  const plain = !quoted && /(^|\s)(-|[^\s:]+:)\s+$/.test(lead) && lead.trim() !== '';
  const needsQuotes = /[{}[\]:]|\s#|^[~*&!|>%@`'"]|^\s|\s$/.test(measure) || /^~?$/.test(measure.trim());
  return { from, to, insert: plain && needsQuotes ? `"${measure}"` : measure };
}

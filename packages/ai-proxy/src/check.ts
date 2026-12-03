/**
 * check.ts: is a model's answer usable? Fix edits are applied and the score
 * compiled; a new bar must compile and last as many beats as the old one.
 * Every function returns an error message for the model, or the result.
 */
import { compileDoc, parseYaml, parseYamlWithSource, playMeasureEntries } from '@play.yaml/core';
import type { PlayInput, SongDoc } from '@play.yaml/core';
import { LIMITS } from './contract';
import type { LineEdit } from './contract';

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

/** Compile a score; undefined when it compiles, else the error message. */
export function compileError(score: string): string | undefined {
  try {
    compileDoc(parseYaml(score) as SongDoc);
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** Check the edits' shape against the score and apply them. */
export function applyLineEdits(score: string, edits: unknown): Checked<{ score: string; edits: LineEdit[] }> {
  if (!Array.isArray(edits) || edits.length === 0) return fail('The answer has no edits.');
  if (edits.length > LIMITS.edits) return fail(`At most ${LIMITS.edits} edits.`);
  const lines = score.split('\n');
  const clean: LineEdit[] = [];
  for (const e of edits) {
    const { fromLine, toLine, text } = (e ?? {}) as Partial<LineEdit>;
    if (!Number.isInteger(fromLine) || !Number.isInteger(toLine) || typeof text !== 'string') {
      return fail('Each edit needs whole-number fromLine and toLine and a text.');
    }
    const from = fromLine as number;
    const to = toLine as number;
    if (from < 1 || to < from || to > lines.length) {
      return fail(`Edit lines ${from}-${to} are outside the score's lines 1-${lines.length}.`);
    }
    const body = text.replace(/\r/g, '').replace(/\n$/, '');
    if (body.split('\n').length > LIMITS.editLines || to - from + 1 > LIMITS.editLines) {
      return fail(`An edit may replace or write at most ${LIMITS.editLines} lines.`);
    }
    clean.push({ fromLine: from, toLine: to, text: body });
  }
  const sorted = [...clean].sort((a, b) => a.fromLine - b.fromLine);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].fromLine <= sorted[i - 1].toLine) return fail('Edits overlap.');
  }
  // Bottom up, so earlier line numbers stay true.
  const out = [...lines];
  for (const e of [...sorted].reverse()) out.splice(e.fromLine - 1, e.toLine - e.fromLine + 1, ...(e.text === '' ? [] : e.text.split('\n')));
  return { ok: true, value: { score: out.join('\n'), edits: sorted } };
}

/** The applied fix must compile. */
export function checkFix(score: string, edits: unknown): Checked<LineEdit[]> {
  const applied = applyLineEdits(score, edits);
  if (!applied.ok) return applied;
  const error = compileError(applied.value.score);
  if (error) return fail(`The fixed score still doesn't compile: ${error}`);
  return { ok: true, value: applied.value.edits };
}

/** How a measure behaves on its own: its length and the next bar's (a `||2/4||` inside it moves the next), and its warnings. */
export interface MeasureShape {
  beats: number;
  nextBeats: number;
  warnings: string[];
}

/** Compile a measure alone, followed by a rest bar, with the track's meter and kit. */
export function measureShape(measure: string, context: BarContext = {}): Checked<MeasureShape> {
  const doc: Record<string, unknown> = { play: [measure, '~'] };
  if (context.measure != null) doc.measure = context.measure;
  if (context.kit != null) doc.kit = context.kit;
  try {
    const song = compileDoc(doc as SongDoc, { written: true });
    const bars = song.tracks[0]?.bars ?? [];
    return {
      ok: true,
      value: {
        beats: bars[0]?.beats ?? 0,
        nextBeats: bars[1]?.beats ?? 0,
        warnings: song.warnings.map((w) => w.replace(/^main: bar \d+: /, '')),
      },
    };
  } catch (error) {
    return fail(`The bar doesn't compile: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Strip what a model may wrap a bar in: surrounding quotes, a leading "- ", trailing whitespace. */
export function cleanMeasure(raw: string): string {
  let m = raw.trim().replace(/^-\s+/, '');
  if (/^(".*"|'.*')$/.test(m)) m = m.slice(1, -1);
  return m.trim();
}

interface TrackSpot {
  path: (string | number)[];
  node: { play?: PlayInput; measure?: unknown; tracks?: Record<string, unknown> };
}

/** The track named `name` anywhere under `tracks:` (depth first), or the document for "". */
function findTrack(doc: any, name: string): TrackSpot | undefined {
  if (!doc || typeof doc !== 'object') return undefined;
  if (name === '') return { path: [], node: doc };
  const walk = (node: any, path: (string | number)[]): TrackSpot | undefined => {
    const tracks = node?.tracks;
    if (!tracks || typeof tracks !== 'object') return undefined;
    for (const [key, child] of Object.entries(tracks)) {
      if (!child || typeof child !== 'object') continue;
      if (key === name) return { path: [...path, 'tracks', key], node: child as TrackSpot['node'] };
      const found = walk(child, [...path, 'tracks', key]);
      if (found) return found;
    }
    return undefined;
  };
  return walk(doc, []);
}

/**
 * Put `next` in place of the bar's measure string in the score's text, or
 * undefined when the bar can't be found as written (in sections, behind an
 * alias, from a generator). Finds the track's `play:` text and, inside it,
 * the occurrence of `measure` that is this bar: the k-th one, where k counts
 * the same string in earlier bars.
 */
export function replaceBar(score: string, track: string, bar: number, measure: string, next: string): string | undefined {
  let parsed: ReturnType<typeof parseYamlWithSource>;
  try {
    parsed = parseYamlWithSource(score);
  } catch {
    return undefined;
  }
  const spot = findTrack(parsed.doc, track);
  if (!spot || spot.node.play == null) return undefined;
  const want = measure.trim();
  const entries = playMeasureEntries(spot.node.play);
  const at = entries.findIndex((e) => e.index === bar - 1 && e.text === want);
  if (at < 0) return undefined;
  const nth = entries.slice(0, at).filter((e) => e.text === want).length;
  const range = parsed.source.value([...spot.path, 'play']);
  if (!range) return undefined;
  const block = score.slice(range.start.offset, range.end.offset);
  // An occurrence that is the whole measure: bounded by a quote, line start/end or `: `.
  const escaped = want.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(^|["'\\n]|:\\s|-\\s)\\s*(${escaped})\\s*(?=$|["'\\n]|\\s#)`, 'g');
  let seen = 0;
  for (let m = re.exec(block); m; m = re.exec(block)) {
    const start = m.index + m[0].lastIndexOf(m[2]);
    if (seen++ === nth) {
      const from = range.start.offset + start;
      return score.slice(0, from) + next + score.slice(from + want.length);
    }
    re.lastIndex = m.index + 1;
  }
  return undefined;
}

/**
 * A new bar must compile alone, last as many beats as the old one, and,
 * when the bar can be found in the score, leave the score compiling.
 */
export function checkBar(score: string, track: string, bar: number, measure: string, raw: unknown): Checked<string> {
  if (typeof raw !== 'string') return fail('The answer has no measure.');
  const next = cleanMeasure(raw);
  if (!next) return fail('The new measure is empty.');
  if (next.length > LIMITS.measure) return fail(`The new measure is over ${LIMITS.measure} characters.`);
  if (/[\n\r]/.test(next)) return fail('The new measure must be one line.');
  if (next === measure.trim()) return fail('The new measure is the same as the old one.');
  const context = contextOf(score, track);
  const before = measureShape(measure, context);
  const after = measureShape(next, context);
  if (!after.ok) return after;
  if (before.ok) {
    const b = before.value;
    const a = after.value;
    if (Math.abs(b.beats - a.beats) > 1e-6) {
      return fail(`The new measure lasts ${a.beats} beats; the original lasts ${b.beats}.`);
    }
    if (Math.abs(b.nextBeats - a.nextBeats) > 1e-6) {
      return fail('The new measure changes the meter of the bars after it; keep the meter.');
    }
    const added = a.warnings.filter((w) => !b.warnings.includes(w));
    if (added.length) return fail(`The new measure has tokens the compiler doesn't know: ${added.slice(0, 3).join('; ')}`);
  }
  const patched = replaceBar(score, track, bar, measure, next);
  if (patched !== undefined) {
    const error = compileError(patched);
    if (error) return fail(`The score with the new measure doesn't compile: ${error}`);
  }
  return { ok: true, value: next };
}

/** The props a bar alone needs to compile like it does in place: the meter and the drum kit, as the track inherits them. */
export type BarContext = { measure?: unknown; kit?: unknown };

function contextOf(score: string, track: string): BarContext {
  const pick = (node: any, ctx: BarContext): BarContext => ({
    measure: node?.measure ?? ctx.measure,
    kit: node?.kit ?? ctx.kit,
  });
  try {
    const doc = parseYaml(score);
    const root = pick(doc, {});
    if (!track) return root;
    const walk = (node: any, ctx: BarContext): BarContext | undefined => {
      for (const [key, child] of Object.entries(node?.tracks ?? {})) {
        if (!child || typeof child !== 'object') continue;
        const here = pick(child, ctx);
        if (key === track) return here;
        const found = walk(child, here);
        if (found) return found;
      }
      return undefined;
    };
    return walk(doc, root) ?? root;
  } catch {
    return {};
  }
}

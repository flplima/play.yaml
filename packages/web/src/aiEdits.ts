/**
 * aiEdits.ts: turn the AI proxy's answers into text edits, and refuse what
 * would break the score. Pure: test.ts covers it.
 */
import { applyEdits, compileDoc } from '@play.yaml/core';
import type { Diagnostic, TextEdit } from '@play.yaml/core';
import { LIMITS } from '../../ai-proxy/src/contract';
import type { LineEdit, ScoreError } from '../../ai-proxy/src/contract';
import { measureEdit } from './noteEdit';
import { parseScore } from './parseScore';

/** The score's compile warnings, or null when it does not compile. */
function warningsOf(text: string): string[] | null {
  try {
    const { doc, source } = parseScore(text);
    return compileDoc(doc, { source }).warnings;
  } catch {
    return null;
  }
}

/** The compile errors as a fix request sends them: 1-based line (1 when unknown) and message. */
export function scoreErrors(text: string, diagnostics: readonly Diagnostic[]): ScoreError[] {
  return diagnostics
    .filter((d) => d.severity === 'error')
    .slice(0, LIMITS.errors)
    .map((d) => ({
      line: d.range ? text.slice(0, d.range.start.offset).split('\n').length : 1,
      message: d.message,
    }));
}

/**
 * The proxy's line edits as text edits on `text`. An empty `text` removes the
 * lines. Null when one is out of range, overlaps another or is over the limits.
 */
export function lineEdits(text: string, edits: readonly LineEdit[]): TextEdit[] | null {
  if (edits.length > LIMITS.edits) return null;
  const starts = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  const sorted = [...edits].sort((a, b) => a?.fromLine - b?.fromLine);
  const out: TextEdit[] = [];
  let done = 0;
  for (const edit of sorted) {
    const { fromLine, toLine, text: lines } = edit ?? {};
    if (!Number.isInteger(fromLine) || !Number.isInteger(toLine) || typeof lines !== 'string') return null;
    if (fromLine <= done || toLine < fromLine || toLine > starts.length) return null;
    if (toLine - fromLine + 1 > LIMITS.editLines || lines.split('\n').length > LIMITS.editLines) return null;
    done = toLine;
    let from = starts[fromLine - 1];
    const next = starts[toLine]; // undefined when toLine is the last line
    const to = next === undefined ? text.length : next - 1;
    if (lines !== '') out.push({ from, to, insert: lines });
    else if (next !== undefined) out.push({ from, to: next, insert: '' });
    else {
      // The last lines go, with the newline before them.
      from = Math.max(0, from - 1);
      out.push({ from, to, insert: '' });
    }
  }
  return out;
}

/**
 * The edit that puts the AI's measure string where the bar's was, [from, to).
 * Null when it is not one measure string: more lines, over the limit, or
 * carrying quotes that would end the YAML string around it.
 */
export function barEdit(text: string, from: number, to: number, measure: string): TextEdit | null {
  if (measure.length > LIMITS.measure || /[\n\r"\\]/.test(measure)) return null;
  if (text[from - 1] === "'" && measure.includes("'")) return null;
  return measureEdit(text, from, to, measure);
}

/**
 * The edits, if the score they leave compiles; else null. With `noNewWarnings`
 * they must not add a warning either: a token the compiler can't read is only
 * a warning, and plays as silence.
 */
export function ifCompiles(text: string, edits: TextEdit[] | null, noNewWarnings = false): TextEdit[] | null {
  if (!edits) return null;
  let next: string;
  try {
    next = applyEdits(text, edits);
  } catch {
    return null;
  }
  const after = warningsOf(next);
  if (!after) return null;
  if (!noNewWarnings) return edits;
  const before = new Set(warningsOf(text) ?? []);
  return after.every((w) => before.has(w)) ? edits : null;
}

/** What the status adds when today's AI budget runs low. */
export function budgetSuffix(budgetLeft: unknown): string {
  if (typeof budgetLeft !== 'number' || !(budgetLeft < 0.3)) return '';
  return ` · AI today: ${Math.round(Math.max(0, budgetLeft) * 100)}% left`;
}

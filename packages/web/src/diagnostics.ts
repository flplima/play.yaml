import { setDiagnostics } from '@codemirror/lint';
import type { Diagnostic as CmDiagnostic } from '@codemirror/lint';
import { EditorView } from '@codemirror/view';
import { EditorSelection } from '@codemirror/state';
import type { Diagnostic } from '@play.yaml/core';

/**
 * Show the compile result's errors and warnings in the editor: a squiggle
 * under each range and a mark in the gutter. A diagnostic with no range is
 * left to the status area. Offsets are clamped to the document, which may be
 * a keystroke ahead of the compile that produced them.
 */
export function showDiagnostics(view: EditorView, diagnostics: Diagnostic[]): void {
  const length = view.state.doc.length;
  const marks: CmDiagnostic[] = [];
  for (const d of diagnostics) {
    if (!d.range) continue;
    const from = Math.min(d.range.start.offset, length);
    // An empty range (a missing value) still gets one character to underline.
    const to = Math.min(Math.max(d.range.end.offset, from + 1), length);
    marks.push({ from, to: Math.max(to, from), severity: d.severity, message: d.message });
  }
  view.dispatch(setDiagnostics(view.state, marks));
}

/** Select `from`–`to` in the editor and scroll it into view. */
export function revealRange(view: EditorView, from: number, to: number, focus: boolean): void {
  const length = view.state.doc.length;
  const a = Math.min(from, length);
  const b = Math.min(Math.max(to, a), length);
  view.dispatch({
    selection: EditorSelection.range(a, b),
    effects: EditorView.scrollIntoView(EditorSelection.range(a, b), { y: 'center' }),
  });
  if (focus) view.focus();
}

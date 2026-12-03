/**
 * swapFlash.ts: when a live edit lands, the bar it lands on flashes in the
 * Code tab, so you see where the music picked up your change.
 */
import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView } from '@codemirror/view';
import type { DecorationSet } from '@codemirror/view';
import { buildNoteSpans } from './noteSpans';

/** How long the flash lasts (ms). Matches swap-flash in index.css. */
export const FLASH_MS = 900;

/** Where a live edit landed: the beat it took effect on, and when (a fresh value restarts the flash). */
export interface SwapLanding {
  beat: number;
  at: number;
}

/** The text of every measure that starts on `beat`, one per track (and per repeat pass). */
export function barRangesAt(text: string, beat: number): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  buildNoteSpans(text, (bar) => {
    if (Math.abs(bar.startBeat - beat) < 1e-6 && !out.some((r) => r.from === bar.from)) out.push({ from: bar.from, to: bar.to });
  });
  return out.sort((a, b) => a.from - b.from);
}

export const flashRanges = StateEffect.define<{ from: number; to: number }[]>();

const flashMark = Decoration.mark({ class: 'cm-swap-flash' });

const flashField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    let next = value.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(flashRanges)) {
        const max = tr.newDoc.length;
        next = Decoration.set(
          e.value.filter((r) => r.from < r.to && r.to <= max).map((r) => flashMark.range(r.from, r.to)),
          true,
        );
      }
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

const timers = new WeakMap<EditorView, number>();

/** Flash these ranges, then clear them. A new flash replaces the last. */
export function flash(view: EditorView, ranges: { from: number; to: number }[]): void {
  window.clearTimeout(timers.get(view));
  // Clear first so the CSS animation restarts on a range that is flashing already.
  view.dispatch({ effects: flashRanges.of([]) });
  if (!ranges.length) return;
  view.dispatch({ effects: flashRanges.of(ranges) });
  timers.set(view, window.setTimeout(() => view.dispatch({ effects: flashRanges.of([]) }), FLASH_MS));
}

export const swapFlashExtension = [flashField];

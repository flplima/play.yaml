/**
 * transport.ts: where a click or a key puts the playhead, and which keys are
 * the transport's. Bars are the unit: a click lands on the start of a bar.
 */

/** Preview speeds. The score's own tempo is 1. */
export const SPEEDS = [0.5, 1, 1.5] as const;

/** The start of the bar nearest to `beat`, in beats, kept inside the song. */
export function snapToBar(beat: number, measureBeats: number, lengthBeats: number): number {
  const measure = Math.max(1, measureBeats);
  const last = Math.max(0, Math.ceil(lengthBeats / measure) - 1);
  return Math.min(last, Math.max(0, Math.round(beat / measure))) * measure;
}

/** The start of the bar `delta` bars from the one `beat` is in. */
export function stepBar(beat: number, delta: number, measureBeats: number, lengthBeats: number): number {
  const measure = Math.max(1, measureBeats);
  const last = Math.max(0, Math.ceil(lengthBeats / measure) - 1);
  const bar = Math.floor(Math.max(0, beat) / measure) + delta;
  return Math.min(last, Math.max(0, bar)) * measure;
}

/**
 * A loop over bars `from` to `to` (1-based, inclusive) as a beat window, kept
 * inside the song; undefined when nothing is left of it (a score shortened
 * under the range).
 */
export function barsToBeats(
  range: { from: number; to: number },
  measureBeats: number,
  lengthBeats: number,
): { from: number; to: number } | undefined {
  const from = (Math.max(1, range.from) - 1) * measureBeats;
  const to = Math.min(Math.max(range.from, range.to) * measureBeats, lengthBeats);
  return from < to ? { from, to } : undefined;
}

/** Elements that own every key: typing, menus, the song picker. */
const OWNS_KEYS =
  'input, textarea, select, [contenteditable], .cm-editor, [role=menu], [role=listbox], [role=dialog], [role=combobox]';
/** Elements that own the arrows only: a slider moves with them. (A tab or radio group gives them up: stepping bars wins.) */
const OWNS_ARROWS = '[role=slider]';

/** True when a key press is aimed at something that needs it for itself. */
export function keyBelongsToTarget(target: EventTarget | null, arrow = false): boolean {
  if (!(target instanceof Element)) return false;
  return target.closest(OWNS_KEYS) !== null || (arrow && target.closest(OWNS_ARROWS) !== null);
}

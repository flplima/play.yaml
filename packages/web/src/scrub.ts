/**
 * scrub.ts: drag a number in the editor to change it. A grip sits left of every
 * numeric prop on screen; dragging it, or Alt+= and Alt+- with the cursor in the
 * number, rewrites that value in the YAML and nothing else.
 */
import { Annotation, EditorSelection, Facet, Transaction } from '@codemirror/state';
import type { Extension } from '@codemirror/state';
import { isolateHistory, undo } from '@codemirror/commands';
import { Decoration, EditorView, ViewPlugin, WidgetType, keymap } from '@codemirror/view';
import type { DecorationSet, ViewUpdate } from '@codemirror/view';
import { flushSync } from 'react-dom';
import { setValue } from '@play.yaml/core';
import type { TextEdit, YamlSource } from '@play.yaml/core';
import { parseScore } from './parseScore';
import { GRUVBOX as g } from './palette';
import { dragValue, findTargets, mapCursor, stepValue } from './scrubValue';
import type { Modifiers, ScrubTarget } from './scrubValue';

/** Where a refused edit is reported. */
const reportError = Facet.define<(message: string) => void, (message: string) => void>({
  combine: (values) => values[0] ?? (() => {}),
});

/** Marks the edits of a scrub, so a drag can tell them from anyone else's. */
const scrubEdit = Annotation.define<boolean>();

function targetsOf(text: string): ScrubTarget[] {
  try {
    return findTargets(parseScore(text).source);
  } catch {
    return []; // text that does not parse has no grips
  }
}

/**
 * Run an edit and let React render it before going on. Pointer moves and frames
 * are not urgent to React, and the editor's wrapper, handed a value one edit old,
 * would later write it back over the text.
 */
const commit = (edit: () => void) => flushSync(edit);

/** Replace one number, leaving the cursor and any selection where they were. */
function rewrite(view: EditorView, edit: TextEdit, ...annotations: Annotation<unknown>[]): void {
  const { from, to, insert } = edit;
  const map = (pos: number) => mapCursor(pos, from, to, insert.length);
  const { selection } = view.state;
  commit(() =>
    view.dispatch({
      changes: edit,
      selection: EditorSelection.create(
        selection.ranges.map((r) => EditorSelection.range(map(r.anchor), map(r.head))),
        selection.mainIndex,
      ),
      annotations: [scrubEdit.of(true), ...annotations],
    }),
  );
}

const refusal = (target: ScrubTarget, error: unknown) =>
  `Could not change ${target.path.join('.')}: ${error instanceof Error ? error.message : String(error)}`;

/**
 * One drag, from pointer down to release. Every frame's edit is worked out from
 * the text and parse the drag began with (see `EditOptions.verify` in core), and
 * the whole drag is one entry in the undo history.
 */
class Drag {
  private readonly text: string;
  private readonly source: YamlSource;
  /** Frames share a time, so the history joins them however long the drag takes. */
  private readonly time = Date.now();
  private value: number;
  /** How long the number is now, in the editor. */
  private length: number;
  private edits = 0;
  private frame = 0;
  private dx = 0;
  private readonly pointer: number;
  private readonly startX: number;
  private readonly mouse: boolean;
  private mods: Modifiers = {};

  constructor(
    private readonly view: EditorView,
    private readonly target: ScrubTarget,
    down: PointerEvent,
    private readonly done: () => void,
  ) {
    this.pointer = down.pointerId;
    this.startX = down.clientX;
    this.mouse = down.pointerType === 'mouse';
    this.text = view.state.doc.toString();
    this.source = parseScore(this.text).source;
    this.value = target.value;
    this.length = target.to - target.from;
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.onCancel);
    // The grip is redrawn as the text changes, so the editor holds the pointer.
    try {
      view.dom.setPointerCapture(this.pointer);
    } catch {
      // The pointer is gone already: the window listeners still see its release.
    }
    view.dom.classList.add('cm-scrubbing');
  }

  private track(e: PointerEvent): void {
    this.dx = e.clientX - this.startX;
    this.mods = { shift: e.shiftKey, alt: e.altKey };
  }

  private onMove = (e: PointerEvent) => {
    if (e.pointerId !== this.pointer) return;
    e.preventDefault();
    this.track(e);
    // One edit a frame, however fast the pointer reports.
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0;
      this.write(dragValue(this.target.value, this.dx, this.target.spec, this.mods));
    });
  };

  private onUp = (e: PointerEvent) => {
    if (e.pointerId !== this.pointer) return;
    this.track(e);
    this.finish(dragValue(this.target.value, this.dx, this.target.spec, this.mods));
  };

  private onCancel = (e: PointerEvent) => {
    if (e.pointerId === this.pointer) this.finish(this.target.value);
  };

  private edit(value: number, verify: boolean): TextEdit {
    return setValue(this.text, this.target.path, value, { source: this.source, verify })[0];
  }

  /** Put this frame's number where the last one is. */
  private replace(insert: string): void {
    const { from } = this.target;
    const edit = { from, to: from + this.length, insert };
    this.length = insert.length;
    rewrite(
      this.view,
      edit,
      Transaction.time.of(this.time),
      // The first frame starts a history entry of its own.
      ...(this.edits++ ? [] : [isolateHistory.of('before')]),
    );
  }

  private write(value: number): void {
    if (value === this.value) return;
    try {
      this.replace(this.edit(value, false).insert);
      this.value = value;
    } catch (error) {
      this.view.state.facet(reportError)(refusal(this.target, error));
      this.stop();
    }
  }

  /** Release: land on `value`, check the result once, and close the history entry. */
  private finish(value: number): void {
    this.write(value);
    this.stop();
    if (!this.edits) return; // a click, or a drag that never moved a step
    // So that Ctrl+Z reaches the editor. Not on touch: focus opens the keyboard.
    if (this.mouse) this.view.focus();
    const close = () => this.view.dispatch({ annotations: isolateHistory.of('after') });
    if (this.value === this.target.value) {
      // Back where it began: drop the entry rather than keep one that does nothing.
      commit(() => undo(this.view));
      return;
    }
    try {
      this.edit(this.value, true);
      close();
    } catch (error) {
      commit(() => undo(this.view));
      this.view.state.facet(reportError)(refusal(this.target, error));
    }
  }

  /** Let go of the pointer, keeping the text as it is. */
  stop(): void {
    cancelAnimationFrame(this.frame);
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    window.removeEventListener('pointercancel', this.onCancel);
    if (this.view.dom.hasPointerCapture(this.pointer)) this.view.dom.releasePointerCapture(this.pointer);
    this.view.dom.classList.remove('cm-scrubbing');
    this.done();
  }
}

class Grip extends WidgetType {
  eq(): boolean {
    return true; // every grip looks the same; what it drags is read from where it sits
  }

  toDOM(view: EditorView): HTMLElement {
    const el = document.createElement('span');
    el.className = 'cm-scrub-grip';
    el.title = 'Drag to change. Shift ×10, Alt ÷10';
    el.setAttribute('aria-hidden', 'true');
    el.addEventListener('pointerdown', (e) => view.plugin(scrubPlugin)?.start(el, e));
    // A touch on the grip is a drag, never a tap into the text (which opens the keyboard).
    el.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
    return el;
  }
}

const grip = Decoration.widget({ widget: new Grip(), side: -1 });

const scrubPlugin = ViewPlugin.fromClass(
  class {
    targets: ScrubTarget[];
    decorations: DecorationSet;
    private drag: Drag | null = null;

    constructor(readonly view: EditorView) {
      this.targets = targetsOf(view.state.doc.toString());
      this.decorations = this.draw();
    }

    /** Grips for the numbers on screen only. */
    private draw(): DecorationSet {
      const { visibleRanges } = this.view;
      return Decoration.set(
        this.targets
          .filter((t) => visibleRanges.some((r) => t.from >= r.from && t.from <= r.to))
          .map((t) => grip.range(t.from)),
      );
    }

    update(update: ViewUpdate): void {
      if (update.docChanged) {
        // Someone else changed the text under a drag (undo, another score): drop it.
        if (this.drag && update.transactions.some((tr) => tr.docChanged && !tr.annotation(scrubEdit))) this.drag.stop();
        if (this.drag) {
          // Only the dragged number changes, so the grips just move: no parse per frame.
          this.targets = this.targets.map((t) => ({
            ...t,
            from: update.changes.mapPos(t.from, -1),
            to: update.changes.mapPos(t.to, 1),
          }));
        } else {
          this.targets = targetsOf(update.state.doc.toString());
        }
      }
      if (update.docChanged || update.viewportChanged) this.decorations = this.draw();
    }

    start(el: HTMLElement, e: PointerEvent): void {
      if (e.button !== 0 || this.drag) return;
      e.preventDefault(); // keep the cursor and the focus where they are
      const at = this.view.posAtDOM(el);
      // Read afresh: after a drag the values here still hold what they were before it.
      this.targets = targetsOf(this.view.state.doc.toString());
      const target = this.targets.find((t) => t.from === at);
      if (!target) return;
      this.drag = new Drag(this.view, target, e, () => {
        this.drag = null;
      });
    }

    destroy(): void {
      this.drag?.stop();
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

/** Alt+= and Alt+- on the number under the cursor. False elsewhere, so the key stays free. */
function stepAtCursor(view: EditorView, steps: 1 | -1, mods: Modifiers): boolean {
  const { head } = view.state.selection.main;
  const text = view.state.doc.toString();
  const target = targetsOf(text).find((t) => t.from <= head && head <= t.to);
  if (!target) return false;
  const value = stepValue(target.value, steps, target.spec, mods);
  if (value === target.value) return true;
  try {
    const [edit] = setValue(text, target.path, value, { source: parseScore(text).source });
    rewrite(view, edit);
  } catch (error) {
    view.state.facet(reportError)(refusal(target, error));
  }
  return true;
}

const keys = keymap.of([
  { key: 'Alt-=', run: (v) => stepAtCursor(v, 1, {}), shift: (v) => stepAtCursor(v, 1, { shift: true }) },
  { key: 'Alt--', run: (v) => stepAtCursor(v, -1, {}), shift: (v) => stepAtCursor(v, -1, { shift: true }) },
]);

/** Subtle: six dots in the gutter colour, brighter under the pointer. */
const theme = EditorView.theme({
  '.cm-scrub-grip': {
    position: 'relative',
    display: 'inline-block',
    width: '6px',
    height: '0.9em',
    marginRight: '2px',
    verticalAlign: 'middle',
    backgroundImage: `radial-gradient(circle, ${g.bg4} 1px, transparent 1.4px)`,
    backgroundSize: '3px 4px',
    cursor: 'ew-resize',
    touchAction: 'none',
    userSelect: 'none',
    '-webkit-user-select': 'none',
    '-webkit-touch-callout': 'none',
  },
  // A wider target than the dots, reaching left over the space after the colon.
  '.cm-scrub-grip::after': { content: '""', position: 'absolute', inset: '-4px 0 -4px -8px' },
  '.cm-scrub-grip:hover': { backgroundImage: `radial-gradient(circle, ${g.yellow} 1px, transparent 1.4px)` },
  '@media (pointer: coarse)': {
    '.cm-scrub-grip::after': { inset: '-8px -4px -8px -18px' },
  },
  '&.cm-scrubbing, &.cm-scrubbing *': { cursor: 'ew-resize !important' },
});

/** Scrubbable numbers. `onError` gets the message when an edit is refused. */
export function scrubNumbers(onError: (message: string) => void): Extension {
  return [reportError.of(onError), scrubPlugin, keys, theme];
}

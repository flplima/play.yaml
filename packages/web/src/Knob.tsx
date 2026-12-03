/**
 * Knob.tsx: the inspector's four big knobs, and the drag, key and wheel
 * handling they share with the mixer's faders (`useTurn`). A drag shows its
 * value as it goes and writes the score once, on release.
 */
import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import type { SourcePath } from '@play.yaml/core';
import { cn } from '@/lib/utils';
import { GRUVBOX as g } from './palette';
import { numberSpec, stepValue } from './scrubValue';
import type { Modifiers, NumberSpec } from './scrubValue';
import { controlOf, originText } from './inspect';
import type { EffectiveProp, InheritedKey } from './inspect';

/** How long the wheel rests before its turns are written, as one edit. */
const WHEEL_MS = 300;

const mods = (e: { shiftKey: boolean; altKey: boolean }): Modifiers => ({ shift: e.shiftKey, alt: e.altKey });

interface TurnOptions {
  /** The value now, own or inherited. */
  value: number;
  spec: NumberSpec;
  disabled: boolean;
  /** Steps a drag of this many pixels is worth (right and down are positive). */
  steps: (dx: number, dy: number, element: Element) => number;
  /** Write the value on this track. */
  onCommit: (value: number) => void;
  /** Back to the inherited value; left out when there is nothing to reset. */
  onReset?: () => void;
}

/** A slider's behaviour: what to show, and the handlers to spread on its element. */
export function useTurn({ value, spec, disabled, steps, onCommit, onReset }: TurnOptions) {
  const [preview, setPreview] = useState<number | null>(null);
  const drag = useRef<{ pointer: number; x: number; y: number; from: number; now: number; moved: boolean } | null>(null);
  const wheel = useRef<{ timer: number; now: number } | null>(null);
  const element = useRef<HTMLDivElement>(null);
  // The wheel writes later, and through a native listener: it needs today's props.
  const latest = useRef({ value, spec, disabled, onCommit });
  latest.current = { value, spec, disabled, onCommit };

  /** Drop turns of the wheel not yet written, and say where they had got to. */
  const takeWheel = () => {
    const w = wheel.current;
    if (!w) return undefined;
    window.clearTimeout(w.timer);
    wheel.current = null;
    return w.now;
  };
  const commit = (next: number) => {
    setPreview(null);
    if (next !== latest.current.value) latest.current.onCommit(next);
  };

  useEffect(() => {
    const el = element.current;
    if (!el) return;
    // Not React's onWheel: that one is passive and can't stop the panel scrolling.
    const onWheel = (e: WheelEvent) => {
      const now = latest.current;
      if (now.disabled || e.ctrlKey || e.metaKey) return;
      // Shift turns a vertical wheel into a horizontal one.
      const delta = e.deltaY || e.deltaX;
      if (!delta) return;
      e.preventDefault();
      const next = stepValue(takeWheel() ?? now.value, delta < 0 ? 1 : -1, now.spec, mods(e));
      setPreview(next);
      wheel.current = {
        now: next,
        timer: window.setTimeout(() => {
          wheel.current = null;
          commit(next);
        }, WHEEL_MS),
      };
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      takeWheel();
    };
  }, []);

  const release = (e: PointerEvent, cancel: boolean) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointer) return;
    drag.current = null;
    if (cancel) setPreview(null);
    else commit(d.now);
  };

  const handlers = {
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
      if (disabled || e.button !== 0 || drag.current) return;
      e.preventDefault();
      e.currentTarget.focus({ preventScroll: true });
      const from = takeWheel() ?? value;
      drag.current = { pointer: e.pointerId, x: e.clientX, y: e.clientY, from, now: from, moved: false };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: PointerEvent<HTMLDivElement>) => {
      const d = drag.current;
      if (!d || e.pointerId !== d.pointer) return;
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      // A shaky click is not a turn.
      if (!d.moved && Math.hypot(dx, dy) < 3) return;
      d.moved = true;
      d.now = stepValue(d.from, steps(dx, dy, e.currentTarget), spec, mods(e));
      setPreview(d.now);
    },
    onPointerUp: (e: PointerEvent) => release(e, false),
    onPointerCancel: (e: PointerEvent) => release(e, true),
    onDoubleClick: () => {
      if (!disabled) onReset?.();
    },
    onKeyDown: (e: KeyboardEvent) => {
      if (disabled || e.ctrlKey || e.metaKey) return;
      const by: Record<string, number> = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 10, PageDown: -10 };
      if (by[e.key]) {
        e.preventDefault();
        e.stopPropagation();
        commit(stepValue(takeWheel() ?? value, by[e.key], spec, mods(e)));
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && onReset) {
        e.preventDefault();
        e.stopPropagation();
        takeWheel();
        setPreview(null);
        onReset();
      }
    },
  };
  return { shown: preview ?? value, turning: preview !== null, ref: element, handlers };
}

// ── the knobs ────────────────────────────────────────────────────────────

/** The four, with the ends of each dial. `gate` and `humanize` can be written past theirs. */
const KNOBS: { key: InheritedKey; min: number; max: number }[] = [
  { key: 'velocity', min: 1, max: 127 },
  { key: 'gate', min: 0, max: 2 },
  { key: 'humanize', min: 0, max: 1 },
  { key: 'rubato', min: 0, max: 1 },
];

interface SmartKnobsProps {
  /** The selected track's effective props (inspect.ts). */
  props: EffectiveProp[];
  path: SourcePath;
  /** The track's colour. */
  color: string;
  onPut: (key: string, value: number) => void;
  onInherit: (key: string) => void;
}

export function SmartKnobs({ props, path, color, onPut, onInherit }: SmartKnobsProps) {
  return (
    <div role="group" aria-label="Knobs" className="mt-2 grid max-w-md grid-cols-4 gap-1 border-b border-border/60 pb-2">
      {KNOBS.map(({ key, min, max }) => {
        const prop = props.find((p) => p.key === key);
        const spec = numberSpec([...path, key]);
        if (!prop || !spec) return null;
        return (
          <Knob
            key={key}
            label={key}
            prop={prop}
            spec={spec}
            min={min}
            max={max}
            color={color}
            onCommit={(value) => onPut(key, value)}
            onReset={() => onInherit(key)}
          />
        );
      })}
    </div>
  );
}

/** The dial runs 270°, from 7:30 round to 4:30. */
const SWEEP = 270;

function point(fraction: number, r: number): [number, number] {
  const a = ((fraction * SWEEP - SWEEP / 2) * Math.PI) / 180;
  return [32 + r * Math.sin(a), 32 - r * Math.cos(a)];
}

function arc(fraction: number, r: number): string {
  const [x0, y0] = point(0, r);
  const [x1, y1] = point(fraction, r);
  return `M ${x0} ${y0} A ${r} ${r} 0 ${fraction * SWEEP > 180 ? 1 : 0} 1 ${x1} ${y1}`;
}

interface KnobProps {
  label: string;
  prop: EffectiveProp;
  spec: NumberSpec;
  min: number;
  max: number;
  color: string;
  onCommit: (value: number) => void;
  onReset: () => void;
}

function Knob({ label, prop, spec, min, max, color, onCommit, onReset }: KnobProps) {
  const control = controlOf(prop);
  const disabled = control.locked !== undefined;
  const { shown, turning, ref, handlers } = useTurn({
    value: control.value ?? 0,
    spec,
    disabled,
    // Up and right turn it up.
    steps: (dx, dy) => Math.round((dx - dy) / spec.px),
    onCommit,
    onReset: control.own ? onReset : undefined,
  });
  const fraction = Math.max(0, Math.min(1, (shown - min) / (max - min)));
  const lit = control.own || turning;
  const empty = control.value === undefined && !turning;
  const valueText = empty ? (prop.value == null ? prop.note ?? '—' : 'custom') : String(shown);
  const origin = originText(prop) || 'own';
  const [tipX, tipY] = point(fraction, 17);
  const [inX, inY] = point(fraction, 7);

  return (
    <div className="flex min-w-0 flex-col items-center leading-tight" data-knob={label}>
      <span className={cn('max-w-full truncate text-[11px]', control.own ? 'font-medium text-foreground' : 'text-muted-foreground')}>{label}</span>
      <div
        ref={ref}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={`${label} knob`}
        aria-valuemin={spec.min}
        aria-valuemax={spec.max}
        aria-valuenow={empty ? undefined : shown}
        aria-valuetext={`${valueText}, ${origin}`}
        aria-disabled={disabled || undefined}
        title={control.locked ?? `Drag up or down to turn (Shift ×10, Alt ÷10).${control.own ? ' Double-click to inherit.' : ''}`}
        className={cn(
          'size-16 touch-none select-none rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          disabled ? 'cursor-not-allowed opacity-40' : 'cursor-ns-resize',
        )}
        {...handlers}
      >
        <svg viewBox="0 0 64 64" className="size-full" aria-hidden="true">
          <path d={arc(1, 28)} fill="none" stroke={g.bg2} strokeWidth="5" strokeLinecap="round" />
          {fraction > 0 && !empty && (
            <path d={arc(fraction, 28)} fill="none" stroke={color} strokeWidth="5" strokeLinecap="round" opacity={lit ? 1 : 0.4} />
          )}
          <circle cx="32" cy="32" r="21" fill={g.bg1} stroke={g.bg3} />
          <line x1={inX} y1={inY} x2={tipX} y2={tipY} stroke={lit ? g.fg : g.bg4} strokeWidth="3" strokeLinecap="round" />
        </svg>
      </div>
      <span className={cn('font-mono text-xs tabular-nums', turning ? 'text-primary' : control.own ? 'text-foreground' : 'text-muted-foreground')}>
        {valueText}
      </span>
      <span className="max-w-full truncate text-[10px] text-muted-foreground/80">{origin}</span>
    </div>
  );
}

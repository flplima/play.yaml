/**
 * InspectorFields.tsx: the inspector's value fields. A number takes a drag on
 * its grip, the arrow keys and typing; a word takes typing, with the words core
 * knows offered as suggestions.
 */
import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { cn } from '@/lib/utils';
import { GRUVBOX as g } from './palette';
import { dragValue, stepValue } from './scrubValue';
import type { Modifiers, NumberSpec } from './scrubValue';

const FIELD =
  'h-7 w-full min-w-0 max-w-64 rounded-md border border-border bg-background px-2 font-mono text-xs text-foreground ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

const mods = (e: { shiftKey: boolean; altKey: boolean }): Modifiers => ({ shift: e.shiftKey, alt: e.altKey });

/** A typed number kept inside the prop's bounds, or undefined when it is not one. */
function parseTyped(text: string, spec: NumberSpec): number | undefined {
  const n = Number(text.trim());
  if (!text.trim() || !Number.isFinite(n)) return undefined;
  const whole = spec.integer ? Math.round(n) : n;
  return Math.min(spec.max ?? Infinity, Math.max(spec.min ?? -Infinity, whole));
}

interface NumberFieldProps {
  value: number;
  spec: NumberSpec;
  label: string;
  /** Write the value. Called once per drag, on release. */
  onCommit: (value: number) => void;
}

/**
 * A number with a drag grip. A drag shows its value here as it goes and writes
 * the score once, on release: one edit, so one undo entry however long it took.
 */
export function NumberField({ value, spec, label, onCommit }: NumberFieldProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const [preview, setPreview] = useState<number | null>(null);
  const drag = useRef<{ pointer: number; x: number; value: number; now: number } | null>(null);

  const down = (e: PointerEvent<HTMLSpanElement>) => {
    if (e.button !== 0 || drag.current) return;
    e.preventDefault();
    drag.current = { pointer: e.pointerId, x: e.clientX, value, now: value };
    e.currentTarget.setPointerCapture(e.pointerId);
    setPreview(value);
  };
  const move = (e: PointerEvent<HTMLSpanElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointer) return;
    d.now = dragValue(d.value, e.clientX - d.x, spec, mods(e));
    setPreview(d.now);
  };
  const up = (e: PointerEvent<HTMLSpanElement>, cancel = false) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointer) return;
    drag.current = null;
    setPreview(null);
    if (!cancel && d.now !== d.value) onCommit(d.now);
  };

  const commitDraft = () => {
    if (draft === null) return;
    const n = parseTyped(draft, spec);
    setDraft(null);
    if (n !== undefined && n !== value) onCommit(n);
  };
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    const steps = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
    if (steps) {
      e.preventDefault();
      const from = draft !== null ? parseTyped(draft, spec) ?? value : value;
      setDraft(null);
      const next = stepValue(from, steps, spec, mods(e));
      if (next !== value) onCommit(next);
    } else if (e.key === 'Enter') {
      commitDraft();
    } else if (e.key === 'Escape') {
      setDraft(null);
    }
  };

  const shown = preview ?? value;
  return (
    <div className="flex w-full min-w-0 max-w-64 items-center gap-1">
      <span
        role="slider"
        aria-label={`Drag to change ${label}`}
        aria-valuenow={shown}
        aria-valuemin={spec.min}
        aria-valuemax={spec.max}
        title="Drag to change. Shift ×10, Alt ÷10"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={(e) => up(e)}
        onPointerCancel={(e) => up(e, true)}
        className="relative h-7 w-3 shrink-0 cursor-ew-resize touch-none select-none rounded-sm after:absolute after:inset-[-6px_-4px] after:content-[''] hover:bg-accent"
        style={{
          backgroundImage: `radial-gradient(circle, ${preview !== null ? g.yellow : g.bg4} 1px, transparent 1.4px)`,
          backgroundSize: '4px 5px',
          backgroundPosition: 'center',
        }}
      />
      <input
        type="text"
        inputMode="decimal"
        aria-label={label}
        value={draft ?? String(shown)}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={key}
        onBlur={commitDraft}
        className={cn(FIELD, preview !== null && 'text-primary')}
      />
    </div>
  );
}

interface TextFieldProps {
  value: string;
  label: string;
  /** Suggested values, from core's lists. */
  options?: string[];
  placeholder?: string;
  autoFocus?: boolean;
  onCommit: (value: string) => void;
  /** Left without a value: Escape, or a blur with nothing typed. */
  onCancel?: () => void;
}

/** A word or a short phrase, written on Enter or when the field loses focus. */
export function TextField({ value, label, options, placeholder, autoFocus, onCommit, onCancel }: TextFieldProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const list = useId();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (autoFocus) input.current?.focus();
  }, [autoFocus]);
  const commit = () => {
    const text = (draft ?? value).trim();
    setDraft(null);
    if (!text) onCancel?.();
    else if (text !== value) onCommit(text);
    else onCancel?.();
  };
  return (
    <>
      <input
        ref={input}
        type="text"
        aria-label={label}
        list={options ? list : undefined}
        placeholder={placeholder}
        value={draft ?? value}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          else if (e.key === 'Escape') {
            setDraft(null);
            onCancel?.();
          }
        }}
        onBlur={commit}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        className={FIELD}
      />
      {options && (
        <datalist id={list}>
          {options.map((o) => (
            <option key={o} value={o} />
          ))}
        </datalist>
      )}
    </>
  );
}

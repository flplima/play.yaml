/**
 * TimelineRuler.tsx: the timeline's bar numbers. Click to seek; drag across
 * bars to set the practice loop (on touch: hold, then drag). The loop shows
 * as a band: drag its edges to change it, × to clear it.
 */
import { memo, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import { X } from 'lucide-react';
import type { BarMap } from './timelineModel';
import { GRUVBOX, withAlpha } from './palette';
import { usePhone } from './usePhone';
import { DRAG_SLOP, HOLD_MS, HOLD_SLOP, useBlockTouchScroll } from './touchHold';

export interface RulerProps {
  map: BarMap;
  px: number;
  every: number;
  height: number;
  grid: CSSProperties;
  onSeek: (clientX: number, lanesLeft: number) => void;
  /** The practice loop (1-based bars, inclusive), or null when off. */
  loopRange: { from: number; to: number } | null;
  onLoopRange: (range: { from: number; to: number } | null) => void;
}

type Range = { from: number; to: number };

/** A press on the ruler: a new range from `anchor`, or one edge of the band moving while the other (`anchor`) stays. */
interface Gesture {
  id: number;
  kind: 'new' | 'edge';
  x0: number;
  y0: number;
  anchor: number;
  touch: boolean;
  dragging: boolean;
  timer: number;
}

const span = (a: number, b: number): Range => ({ from: Math.min(a, b), to: Math.max(a, b) });

const Ruler = memo(function Ruler(p: RulerProps) {
  const phone = usePhone();
  const el = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  // While dragging: the range being drawn, 0-based bars.
  const [preview, setPreview] = useState<Range | null>(null);
  useBlockTouchScroll(el, () => !!gesture.current?.dragging);

  const bars = p.map.starts.length;
  const barAt = (clientX: number) => {
    const left = el.current?.getBoundingClientRect().left ?? 0;
    return Math.max(0, Math.min(bars - 1, Math.floor((clientX - left) / p.px)));
  };
  const labels: number[] = [];
  for (let b = 0; b < bars; b += p.every) labels.push(b);

  const end = () => {
    const g = gesture.current;
    if (g) window.clearTimeout(g.timer);
    gesture.current = null;
    setPreview(null);
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !bars) return;
    const edge = (e.target as HTMLElement).closest<HTMLElement>('[data-loop-edge]')?.dataset.loopEdge;
    const touch = e.pointerType !== 'mouse';
    const range = p.loopRange;
    const g: Gesture = { id: e.pointerId, kind: 'new', x0: e.clientX, y0: e.clientY, anchor: barAt(e.clientX), touch, dragging: false, timer: 0 };
    if (edge && range) {
      // An edge drags at once, finger or mouse: the other edge holds.
      g.kind = 'edge';
      g.anchor = edge === 'from' ? range.to - 1 : range.from - 1;
      g.dragging = true;
      setPreview(span(g.anchor, barAt(e.clientX)));
      e.preventDefault();
    } else if (touch) {
      g.timer = window.setTimeout(() => {
        if (gesture.current !== g) return;
        g.dragging = true;
        setPreview({ from: g.anchor, to: g.anchor });
        navigator.vibrate?.(10);
      }, HOLD_MS);
    }
    gesture.current = g;
    el.current?.setPointerCapture?.(e.pointerId);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    if (!g.dragging) {
      const dx = e.clientX - g.x0;
      const dy = e.clientY - g.y0;
      if (g.touch) {
        if (Math.hypot(dx, dy) > HOLD_SLOP) end(); // a swipe: let it scroll
        return;
      }
      if (Math.abs(dx) <= DRAG_SLOP) return;
      g.dragging = true;
    }
    setPreview(span(g.anchor, barAt(e.clientX)));
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    if (g.dragging) {
      const r = span(g.anchor, barAt(e.clientX));
      p.onLoopRange({ from: r.from + 1, to: r.to + 1 });
    } else if (g.kind === 'new') {
      p.onSeek(e.clientX, el.current!.getBoundingClientRect().left);
    }
    end();
  };

  // The band: the range being drawn, else the loop that is on.
  const shown = preview ?? (p.loopRange ? { from: p.loopRange.from - 1, to: Math.min(bars, p.loopRange.to) - 1 } : null);
  const handleW = phone ? 32 : 10;
  const closeSize = phone ? 32 : 16;
  const bandLeft = shown ? shown.from * p.px : 0;
  const bandW = shown ? (shown.to - shown.from + 1) * p.px : 0;
  const closeInside = bandW >= closeSize + handleW;

  return (
    <div
      ref={el}
      className="absolute inset-x-0 top-0 cursor-pointer select-none"
      style={{ height: p.height, ...p.grid }}
      title="Click to play from this bar; drag across bars to loop them"
      data-timeline-ruler=""
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={end}
      onLostPointerCapture={(e) => gesture.current?.id === e.pointerId && end()}
    >
      {shown && (
        <div
          className="absolute top-0 bottom-0"
          style={{
            left: bandLeft,
            width: bandW,
            background: withAlpha(GRUVBOX.yellow, preview ? 0.3 : 0.22),
            borderTop: `2px solid ${GRUVBOX.yellow}`,
          }}
          role="img"
          aria-label={`Loop bars ${shown.from + 1} to ${shown.to + 1}`}
          data-loop-band=""
        >
          {(['from', 'to'] as const).map((edge) => (
            <div
              key={edge}
              data-loop-edge={edge}
              aria-label={edge === 'from' ? 'Loop start: drag to move it' : 'Loop end: drag to move it'}
              title={edge === 'from' ? 'Drag to move the loop start' : 'Drag to move the loop end'}
              className="absolute inset-y-0 z-10 flex cursor-ew-resize justify-center"
              style={{ [edge === 'from' ? 'left' : 'right']: -handleW / 2, width: handleW, touchAction: 'none' }}
            >
              <div className="h-full w-0.5" style={{ background: GRUVBOX.yellow }} />
            </div>
          ))}
          {!preview && p.loopRange && (
            <button
              type="button"
              aria-label="Clear the loop"
              title="Clear the loop"
              className="absolute top-0 z-20 flex items-center justify-center rounded-sm hover:bg-accent"
              style={{
                width: closeSize,
                height: closeSize,
                ...(closeInside ? { right: handleW / 2 } : { left: bandW + handleW / 2 }),
                color: GRUVBOX.yellow,
                background: withAlpha(GRUVBOX.bg0, 0.85),
              }}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                p.onLoopRange(null);
              }}
            >
              <X className={phone ? 'size-4' : 'size-3'} />
            </button>
          )}
        </div>
      )}
      {labels.map((b) => (
        <span
          key={b}
          className="pointer-events-none absolute bottom-0.5 pl-1 font-mono text-[10px] leading-none text-muted-foreground"
          style={{ left: b * p.px }}
        >
          {b + 1}
        </span>
      ))}
    </div>
  );
});

export default Ruler;

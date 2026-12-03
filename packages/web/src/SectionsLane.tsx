/**
 * SectionsLane.tsx: the song's sections as coloured segments over the bars.
 * Click one to seek there and pick it: a small menu moves it earlier or
 * later, duplicates it or deletes it. Drag a segment left or right to move it
 * in the form (on touch: hold, then drag). Every change rewrites `sections:`
 * in the YAML, one undo step each.
 */
import { memo, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { ArrowLeft, ArrowRight, Copy, Trash2 } from 'lucide-react';
import { deleteSection, duplicateSection, moveSection, sectionOrder } from '@play.yaml/core';
import type { FormChange, SectionSpan, TextEdit } from '@play.yaml/core';
import { Button } from '@/components/ui/button';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { GRUVBOX, TRACK_COLORS, withAlpha } from './palette';
import { parseScore } from './parseScore';
import { usePhone } from './usePhone';
import { DRAG_SLOP, HOLD_MS, HOLD_SLOP, useBlockTouchScroll } from './touchHold';
import { cn } from '@/lib/utils';

export interface SectionsLaneProps {
  spans: SectionSpan[];
  px: number;
  top: number;
  height: number;
  onSeek: (bar: number) => void;
  /** The score, and a way to change it: for rearranging the sections. */
  text: string;
  onEdit: (edits: readonly TextEdit[]) => void;
  setStatus: (message: string | null) => void;
}

/** A colour per section name, in the order they first come. */
function sectionColors(spans: SectionSpan[]): Map<string, string> {
  const colors = new Map<string, string>();
  for (const s of spans) if (!colors.has(s.name)) colors.set(s.name, TRACK_COLORS[(colors.size + 3) % TRACK_COLORS.length]);
  return colors;
}

/** A press on a segment, maybe becoming a drag. */
interface Gesture {
  id: number;
  name: string;
  span: number;
  x0: number;
  y0: number;
  touch: boolean;
  dragging: boolean;
  timer: number;
}

/**
 * Where a section dropped at `x` (px from the lane's left) goes: its index in
 * the form once taken out, as `moveSection` reads it. The other sections
 * count by where their first pass is drawn; ones that never play (`loop: 0`)
 * keep their place.
 */
function dropIndex(spans: SectionSpan[], names: string[], name: string, x: number, px: number): number {
  const others = names.filter((n) => n !== name);
  const firsts: { name: string; mid: number }[] = [];
  for (const s of spans) {
    if (s.name === name || s.bars <= 0 || firsts.some((f) => f.name === s.name)) continue;
    firsts.push({ name: s.name, mid: (s.startBar + s.bars / 2) * px });
  }
  firsts.sort((a, b) => a.mid - b.mid);
  const before = firsts.filter((f) => f.mid < x);
  if (!before.length) return firsts.length ? Math.max(0, others.indexOf(firsts[0].name)) : 0;
  return others.indexOf(before[before.length - 1].name) + 1;
}

/** Where the drop marker goes for a drop at `x`: the left edge of the first pass it lands before. */
function dropMarkerX(spans: SectionSpan[], name: string, x: number, px: number): number {
  let edge = 0;
  for (const s of spans) {
    if (s.name === name || s.bars <= 0) continue;
    const mid = (s.startBar + s.bars / 2) * px;
    if (mid < x) edge = Math.max(edge, (s.startBar + s.bars) * px);
  }
  return edge;
}

const Sections = memo(function Sections(p: SectionsLaneProps) {
  const phone = usePhone();
  const colors = useMemo(() => sectionColors(p.spans), [p.spans]);
  const el = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const [drag, setDrag] = useState<{ name: string; dx: number; x: number } | null>(null);
  const [picked, setPicked] = useState<{ name: string; span: number } | null>(null);
  useBlockTouchScroll(el, () => !!gesture.current?.dragging);

  const names = () => {
    try {
      return sectionOrder(parseScore(p.text).doc);
    } catch {
      return [];
    }
  };
  const apply = (change: () => FormChange) => {
    try {
      const { edits, message } = change();
      if (edits.length) p.onEdit(edits);
      p.setStatus(message.charAt(0).toUpperCase() + message.slice(1));
    } catch (error) {
      p.setStatus(`Could not change the sections: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  const move = (name: string, index: number) => apply(() => moveSection(p.text, name, index));
  const step = (name: string, delta: number) => {
    const order = names();
    const at = order.indexOf(name);
    if (at >= 0) move(name, at + delta);
  };

  const localX = (clientX: number) => clientX - (el.current?.getBoundingClientRect().left ?? 0);
  const end = () => {
    const g = gesture.current;
    if (g) window.clearTimeout(g.timer);
    gesture.current = null;
    setDrag(null);
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLButtonElement>, name: string, span: number) => {
    if (e.button !== 0) return;
    const touch = e.pointerType !== 'mouse';
    const g: Gesture = { id: e.pointerId, name, span, x0: e.clientX, y0: e.clientY, touch, dragging: false, timer: 0 };
    if (touch) {
      g.timer = window.setTimeout(() => {
        if (gesture.current !== g) return;
        g.dragging = true;
        setPicked(null);
        setDrag({ name, dx: 0, x: localX(g.x0) });
        navigator.vibrate?.(10);
      }, HOLD_MS);
    }
    gesture.current = g;
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    const dx = e.clientX - g.x0;
    if (!g.dragging) {
      if (g.touch) {
        if (Math.hypot(dx, e.clientY - g.y0) > HOLD_SLOP) end(); // a swipe: let it scroll
        return;
      }
      if (Math.abs(dx) <= DRAG_SLOP) return;
      g.dragging = true;
      setPicked(null);
    }
    setDrag({ name: g.name, dx, x: localX(e.clientX) });
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    if (g.dragging) {
      move(g.name, dropIndex(p.spans, names(), g.name, localX(e.clientX), p.px));
    } else {
      const s = p.spans[g.span];
      p.onSeek(s.startBar);
      setPicked({ name: g.name, span: g.span });
    }
    end();
  };

  // The picked segment, found again by name after the spans change.
  const pickedSpan = picked ? (p.spans[picked.span]?.name === picked.name ? p.spans[picked.span] : p.spans.find((s) => s.name === picked.name)) : undefined;
  const order = picked ? names() : [];
  const at = picked ? order.indexOf(picked.name) : -1;
  const btn = cn('justify-start', phone && 'h-11 text-sm');

  return (
    <div ref={el} className="absolute inset-x-0" style={{ top: p.top, height: p.height }} data-sections-lane="">
      {p.spans.map((s, i) => {
        if (s.bars <= 0) return null;
        const color = colors.get(s.name)!;
        const dragged = drag?.name === s.name;
        const isPicked = pickedSpan === s;
        return (
          <button
            key={i}
            type="button"
            data-section={s.name}
            className={cn(
              'absolute top-0.5 flex cursor-grab items-center overflow-hidden whitespace-nowrap rounded-sm px-1 text-left text-[10px] font-medium leading-none',
              dragged && 'z-10 cursor-grabbing shadow-lg',
            )}
            style={{
              left: s.startBar * p.px,
              width: Math.max(1, s.bars * p.px - 1),
              height: p.height - 4,
              background: withAlpha(color, s.forever ? 0.18 : 0.3),
              border: s.forever ? `1px dashed ${withAlpha(color, 0.8)}` : undefined,
              outline: isPicked ? `2px solid ${GRUVBOX.yellow}` : undefined,
              outlineOffset: -1,
              color: GRUVBOX.fg,
              transform: dragged ? `translateX(${drag.dx}px)` : undefined,
              opacity: dragged ? 0.85 : undefined,
            }}
            title={`${s.name}${s.pass ? ` (pass ${s.pass + 1})` : ''}: bars ${s.startBar + 1} to ${s.startBar + s.bars}${s.forever ? ', loops forever' : ''}. Click to play from here and edit; drag to move it`}
            onPointerDown={(e) => onPointerDown(e, s.name, i)}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={end}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                p.onSeek(s.startBar);
                setPicked({ name: s.name, span: i });
              }
            }}
          >
            {s.bars * p.px > 18 && (
              <span className="pointer-events-none truncate">
                {s.name}
                {s.pass > 0 && <span className="opacity-60"> ×{s.pass + 1}</span>}
              </span>
            )}
          </button>
        );
      })}
      {drag && (
        <div
          className="pointer-events-none absolute inset-y-0 z-20 w-0.5"
          style={{ left: dropMarkerX(p.spans, drag.name, drag.x, p.px) - 1, background: GRUVBOX.yellow }}
          data-drop-marker=""
        />
      )}
      <Popover open={!!pickedSpan} onOpenChange={(open) => !open && setPicked(null)}>
        {pickedSpan && (
          <PopoverAnchor asChild>
            <div
              className="pointer-events-none absolute top-0"
              style={{ left: pickedSpan.startBar * p.px, width: Math.max(1, pickedSpan.bars * p.px), height: p.height }}
            />
          </PopoverAnchor>
        )}
        <PopoverContent align="start" className="w-auto p-1" onOpenAutoFocus={(e) => e.preventDefault()} aria-label="Section">
          {picked && (
            <div role="group" aria-label={`Section ${picked.name}`} className="flex flex-col gap-0.5">
              <div className="px-2 py-1 font-mono text-[11px] text-muted-foreground">{picked.name}</div>
              <div className="flex gap-0.5">
                <Button variant="ghost" className={btn} disabled={at <= 0} onClick={() => step(picked.name, -1)}>
                  <ArrowLeft /> Earlier
                </Button>
                <Button variant="ghost" className={btn} disabled={at < 0 || at >= order.length - 1} onClick={() => step(picked.name, 1)}>
                  Later <ArrowRight />
                </Button>
              </div>
              <Button variant="ghost" className={btn} onClick={() => apply(() => duplicateSection(p.text, picked.name))}>
                <Copy /> Duplicate
              </Button>
              <Button
                variant="ghost"
                className={btn}
                disabled={order.length <= 1}
                onClick={() => {
                  setPicked(null);
                  apply(() => deleteSection(p.text, picked.name));
                }}
              >
                <Trash2 /> Delete
              </Button>
            </div>
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
});

export default Sections;

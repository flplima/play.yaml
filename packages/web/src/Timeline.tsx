/**
 * Timeline.tsx: the whole song at once. A bar ruler, the sections as coloured
 * segments, one row per track showing the bars it sounds in, and the playhead.
 * Click to seek, click a name to inspect the track, drag a track to write its
 * `wait:`. Mute and solo are for listening only and never touch the score.
 *
 * Bars are drawn equally wide whatever their meter, so every bar line falls on
 * a repeating background and only labels and spans are DOM nodes.
 */
import { FLASH_MS } from './swapFlash';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import { Maximize2, Repeat, ZoomIn, ZoomOut } from 'lucide-react';
import { sectionSpans } from '@play.yaml/core';
import type { SectionSpan } from '@play.yaml/core';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { VisualEditorProps, TrackPath } from './VisualEditor';
import { GRUVBOX, TRACK_COLORS, fgAlpha, trackColor, withAlpha } from './palette';
import { parseScore } from './parseScore';
import { setMutedTracks } from './player';
import { usePhone } from './usePhone';
import {
  barPosition, barStart, labelEvery, mayChangeMeter, silenced, trackRows, uniformBars, waitEdits, writtenBars,
} from './timelineModel';
import type { BarMap, TrackRow } from './timelineModel';

export interface TimelineProps extends VisualEditorProps {
  selected: TrackPath | null;
  onSelect: (track: TrackPath) => void;
}

const MIN_PX = 1.5;
const MAX_PX = 160;
const clampPx = (px: number) => Math.min(MAX_PX, Math.max(MIN_PX, px));

const keyOf = (path: TrackPath) => path.join('\u0000');

function toggled(set: ReadonlySet<string>, key: string): ReadonlySet<string> {
  const next = new Set(set);
  if (!next.delete(key)) next.add(key);
  return next;
}

/** A drag of a track: how far it has gone, in whole bars. */
interface Drag {
  row: string;
  bars: number;
}

/** Vertical bar lines every bar, a stronger one every `every` bars. */
function gridStyle(px: number, every: number, alpha = 0.06): CSSProperties {
  const thin = px >= 4 ? `repeating-linear-gradient(90deg, ${fgAlpha(alpha)} 0 1px, transparent 1px ${px}px)` : '';
  const thick = `repeating-linear-gradient(90deg, ${fgAlpha(alpha * 2)} 0 1px, transparent 1px ${px * every}px)`;
  return { backgroundImage: [thick, thin].filter(Boolean).join(', ') };
}

export default function Timeline(props: TimelineProps) {
  const { visible, selected, onSelect, onSeek, onEdit, setStatus, playing } = props;
  const phone = usePhone();
  const namesW = phone ? 136 : 196;
  const rowH = phone ? 44 : 30;
  const rulerH = phone ? 28 : 24;
  const sectionH = phone ? 28 : 24;

  // Hidden tabs stay mounted: hold what was shown last and skip the work.
  const shown = useRef({ song: props.song, text: props.text, beat: props.currentBeat });
  if (visible) shown.current = { song: props.song ?? shown.current.song, text: props.text, beat: props.currentBeat };
  const { song, text, beat } = shown.current;

  // Bar lines: one meter unless the score may change it, then a written compile, a moment after typing stops.
  const uniform = useMemo(() => uniformBars(song?.lengthBeats ?? 0, song?.measureBeats ?? 4), [song]);
  const [written, setWritten] = useState<BarMap | null>(null);
  const meterChanges = useMemo(() => mayChangeMeter(text), [text]);
  useEffect(() => {
    if (!visible || !meterChanges || !song) {
      if (!meterChanges) setWritten(null);
      return;
    }
    const timer = window.setTimeout(() => {
      try {
        setWritten(writtenBars(parseScore(text).doc, song.lengthBeats, song.measureBeats));
      } catch {
        setWritten(null);
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [visible, meterChanges, text, song]);
  const map = written && written.end >= (song?.lengthBeats ?? 0) - 1e-9 ? written : uniform;
  const bars = map.starts.length;

  const doc = useMemo(() => {
    try {
      return parseScore(text).doc;
    } catch {
      return null;
    }
  }, [text]);
  const sections = useMemo(() => sectionSpans(doc), [doc]);
  const rows = useMemo(() => (song ? trackRows(song, doc, map, sections) : []), [song, doc, map, sections]);

  // ── mute and solo, preview only ────────────────────────────────────────
  const [muted, setMuted] = useState<ReadonlySet<string>>(new Set());
  const [soloed, setSoloed] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => setMutedTracks(silenced(rows, muted, soloed)), [rows, muted, soloed]);
  useEffect(() => () => setMutedTracks(new Set()), []);
  const onMute = useCallback((key: string) => setMuted((m) => toggled(m, key)), []);
  const onSolo = useCallback((key: string) => setSoloed((s) => toggled(s, key)), []);
  const silent = useMemo(() => silenced(rows, muted, soloed), [rows, muted, soloed]);

  // ── zoom ───────────────────────────────────────────────────────────────
  const scroller = useRef<HTMLDivElement>(null);
  const [viewW, setViewW] = useState(0);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewW(el.clientWidth));
    ro.observe(el);
    setViewW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const fitPx = clampPx((Math.max(0, viewW - namesW) - 12) / Math.max(1, bars));
  const [zoom, setZoom] = useState<number | null>(null); // null: fit to width
  const px = zoom ?? fitPx;
  const lanesW = Math.ceil(bars * px) + 12;
  // Another score opens fitted, from its first bar.
  const title = song?.title;
  useEffect(() => {
    setZoom(null);
    scroller.current?.scrollTo({ left: 0 });
  }, [title]);
  /** After a zoom, keep this bar under this x of the lanes. */
  const anchor = useRef<{ bar: number; x: number } | null>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    const a = anchor.current;
    if (!el || !a) return;
    anchor.current = null;
    el.scrollLeft = Math.max(0, a.bar * px - a.x);
  }, [px]);
  const zoomBy = useCallback(
    (factor: number, x?: number) => {
      const el = scroller.current;
      if (!el) return;
      const lanes = Math.max(0, el.clientWidth - namesW);
      const at = x ?? lanes / 2;
      anchor.current = { bar: (el.scrollLeft + at) / px, x: at };
      setZoom(clampPx(px * factor));
    },
    [px, namesW],
  );
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    // Not React's onWheel: that one is passive and can't stop the page zooming.
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const x = e.clientX - el.getBoundingClientRect().left - namesW;
      zoomBy(Math.exp(-e.deltaY * 0.0025), Math.max(0, x));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomBy, namesW]);

  // ── playhead, and keeping it in view while the song plays ──────────────
  const headX = barPosition(map, Math.max(0, beat)) * px;
  const [dragging, setDragging] = useState<Drag | null>(null);
  useEffect(() => {
    const el = scroller.current;
    if (!el || !visible || !playing || dragging) return;
    const lanes = el.clientWidth - namesW;
    if (headX < el.scrollLeft || headX > el.scrollLeft + lanes - 8) el.scrollLeft = Math.max(0, headX - lanes * 0.25);
  }, [headX, visible, playing, dragging, namesW]);

  /** Seek to the start of the bar under a pointer, from the lanes' left edge. */
  const seekAt = useCallback(
    (clientX: number, lanesLeft: number) => {
      const bar = Math.max(0, Math.min(bars - 1, Math.floor((clientX - lanesLeft) / px)));
      onSeek(barStart(map, bar));
    },
    [bars, px, map, onSeek],
  );

  // ── dragging a track writes its wait ───────────────────────────────────
  const write = useCallback(
    (row: TrackRow, shift: number) => {
      if (!row.wait || !shift) return;
      const next = Math.max(0, row.wait.value + shift);
      if (next === row.wait.value) return;
      try {
        const edits = waitEdits(text, parseScore(text).source, row.wait, next);
        if (edits.length) onEdit(edits);
        setStatus(null);
      } catch (error) {
        setStatus(`Could not move ${row.name}: ${error instanceof Error ? error.message : String(error)}`);
      }
    },
    [text, onEdit, setStatus],
  );

  const selectedKey = selected ? keyOf(selected) : null;
  const every = labelEvery(px);
  const grid = useMemo(() => gridStyle(px, every), [px, every]);
  const loopX = song?.loopStartBeats != null ? barPosition(map, song.loopStartBeats) * px : null;
  const headerH = rulerH + (sections.length ? sectionH : 0);

  if (!song) {
    return (
      <div className="flex h-full items-center justify-center p-4 text-xs text-muted-foreground">
        The score does not compile yet, so there is no timeline to show.
      </div>
    );
  }

  const tool = phone ? 'h-11 w-11' : 'h-7 w-7';
  return (
    <div className="flex h-full min-h-0 flex-col text-xs">
      <div className={cn('flex shrink-0 items-center gap-1 border-b border-border px-2', phone ? 'h-12' : 'h-9')}>
        <span className="font-semibold">Timeline</span>
        <span className="ml-2 whitespace-nowrap font-mono text-[11px] text-muted-foreground" aria-live="off">
          bar {Math.min(bars, Math.floor(barPosition(map, Math.max(0, beat))) + 1)} / {bars}
        </span>
        {silent.size > 0 && (
          <button
            type="button"
            className={cn('ml-1 whitespace-nowrap rounded px-1.5 text-[11px] hover:bg-accent', phone && 'h-11')}
            style={{ color: GRUVBOX.yellow }}
            title="Mute and solo are for listening only. Click to hear every track again."
            onClick={() => {
              setMuted(new Set());
              setSoloed(new Set());
            }}
          >
            {phone ? `${silent.size} muted ×` : `${silent.size} silent · reset`}
          </button>
        )}
        <div className="ml-auto flex items-center gap-1">
          <Button variant="ghost" size="icon" className={tool} title="Zoom out (Ctrl + wheel)" aria-label="Zoom out" onClick={() => zoomBy(1 / 1.5)}>
            <ZoomOut />
          </Button>
          <Button variant="ghost" size="icon" className={tool} title="Zoom in (Ctrl + wheel)" aria-label="Zoom in" onClick={() => zoomBy(1.5)}>
            <ZoomIn />
          </Button>
          <Button
            variant={zoom == null ? 'secondary' : 'ghost'}
            size="icon"
            className={tool}
            title="Fit the whole song"
            aria-label="Fit the whole song"
            onClick={() => setZoom(null)}
          >
            <Maximize2 />
          </Button>
        </div>
      </div>

      <div ref={scroller} className="relative min-h-0 flex-1 overflow-auto overscroll-contain" data-timeline-scroller="">
        <div className="relative" style={{ width: namesW + lanesW, minHeight: '100%' }}>
          {/* Ruler and sections stay on top as the rows scroll. */}
          <div className="sticky top-0 z-20 flex bg-background" style={{ height: headerH }}>
            <div
              className="sticky left-0 z-30 flex shrink-0 items-end border-b border-r border-border bg-background px-2 pb-1 text-[10px] uppercase tracking-wider text-muted-foreground"
              style={{ width: namesW }}
            >
              {sections.length ? 'sections · tracks' : 'tracks'}
            </div>
            <div className="relative border-b border-border" style={{ width: lanesW }}>
              <Ruler map={map} px={px} every={every} height={rulerH} grid={grid} onSeek={seekAt} />
              {sections.length > 0 && <Sections spans={sections} px={px} top={rulerH} height={sectionH} onSeek={(bar) => onSeek(barStart(map, bar))} />}
              <div
                className="pointer-events-none absolute inset-y-0 left-0 z-10 w-px"
                style={{ transform: `translateX(${headX}px)`, background: GRUVBOX.yellow, boxShadow: `0 0 4px ${GRUVBOX.yellow}` }}
              />
              {loopX != null && (
                <div
                  className="pointer-events-none absolute top-0 z-10 flex items-center"
                  style={{ left: loopX + 2, height: rulerH, color: GRUVBOX.aqua }}
                  title="The song loops back here"
                >
                  <Repeat className="size-3" />
                </div>
              )}
            </div>
          </div>

          <Rows
            rows={rows}
            px={px}
            rowH={rowH}
            namesW={namesW}
            lanesW={lanesW}
            grid={grid}
            phone={phone}
            selectedKey={selectedKey}
            muted={muted}
            soloed={soloed}
            silent={silent}
            dragging={dragging}
            onSelect={onSelect}
            onMute={onMute}
            onSolo={onSolo}
            onSeek={seekAt}
            onDrag={setDragging}
            onDrop={write}
          />

          {/* The playhead, and where the loop starts, across every lane. */}
          {loopX != null && (
            <div
              className="pointer-events-none absolute bottom-0 z-10 border-l border-dashed"
              style={{ left: namesW + loopX, top: headerH, borderColor: withAlpha(GRUVBOX.aqua, 0.5) }}
            />
          )}
          {props.landing && performance.now() - props.landing.at < FLASH_MS && (
            <div
              key={props.landing.at}
              className="swap-flash pointer-events-none absolute bottom-0 z-[13]"
              style={{ left: namesW + Math.floor(barPosition(map, props.landing.beat)) * px, top: headerH, width: Math.max(2, px) }}
            />
          )}
          <div
            className="pointer-events-none absolute bottom-0 top-0 z-[14] w-px"
            style={{ transform: `translateX(${namesW + headX}px)`, background: GRUVBOX.yellow, boxShadow: `0 0 4px ${GRUVBOX.yellow}` }}
          />
        </div>
      </div>
    </div>
  );
}

// ── the ruler ────────────────────────────────────────────────────────────

const Ruler = memo(function Ruler(p: {
  map: BarMap;
  px: number;
  every: number;
  height: number;
  grid: CSSProperties;
  onSeek: (clientX: number, lanesLeft: number) => void;
}) {
  const labels: number[] = [];
  for (let b = 0; b < p.map.starts.length; b += p.every) labels.push(b);
  return (
    <div
      className="absolute inset-x-0 top-0 cursor-pointer select-none"
      style={{ height: p.height, ...p.grid }}
      title="Click to play from this bar"
      onClick={(e) => p.onSeek(e.clientX, e.currentTarget.getBoundingClientRect().left)}
    >
      {labels.map((b) => (
        <span
          key={b}
          className="absolute bottom-0.5 pl-1 font-mono text-[10px] leading-none text-muted-foreground"
          style={{ left: b * p.px }}
        >
          {b + 1}
        </span>
      ))}
    </div>
  );
});

// ── the sections lane ────────────────────────────────────────────────────

/** A colour per section name, in the order they first come. */
function sectionColors(spans: SectionSpan[]): Map<string, string> {
  const colors = new Map<string, string>();
  for (const s of spans) if (!colors.has(s.name)) colors.set(s.name, TRACK_COLORS[(colors.size + 3) % TRACK_COLORS.length]);
  return colors;
}

const Sections = memo(function Sections(p: {
  spans: SectionSpan[];
  px: number;
  top: number;
  height: number;
  onSeek: (bar: number) => void;
}) {
  const colors = useMemo(() => sectionColors(p.spans), [p.spans]);
  return (
    <div className="absolute inset-x-0" style={{ top: p.top, height: p.height }}>
      {p.spans.map((s, i) =>
        s.bars > 0 ? (
          <button
            key={i}
            type="button"
            className="absolute top-0.5 flex items-center overflow-hidden whitespace-nowrap rounded-sm px-1 text-left text-[10px] font-medium leading-none"
            style={{
              left: s.startBar * p.px,
              width: Math.max(1, s.bars * p.px - 1),
              height: p.height - 4,
              background: withAlpha(colors.get(s.name)!, s.forever ? 0.18 : 0.3),
              border: s.forever ? `1px dashed ${withAlpha(colors.get(s.name)!, 0.8)}` : undefined,
              color: GRUVBOX.fg,
            }}
            title={`${s.name}${s.pass ? ` (pass ${s.pass + 1})` : ''}: bars ${s.startBar + 1} to ${s.startBar + s.bars}${s.forever ? ', loops forever' : ''}`}
            onClick={() => p.onSeek(s.startBar)}
          >
            {s.bars * p.px > 18 && (
              <span className="truncate">
                {s.name}
                {s.pass > 0 && <span className="opacity-60"> ×{s.pass + 1}</span>}
              </span>
            )}
          </button>
        ) : null,
      )}
    </div>
  );
});

// ── the track rows ───────────────────────────────────────────────────────

interface RowsProps {
  rows: TrackRow[];
  px: number;
  rowH: number;
  namesW: number;
  lanesW: number;
  grid: CSSProperties;
  phone: boolean;
  selectedKey: string | null;
  muted: ReadonlySet<string>;
  soloed: ReadonlySet<string>;
  silent: ReadonlySet<string>;
  dragging: Drag | null;
  onSelect: (path: TrackPath) => void;
  onMute: (key: string) => void;
  onSolo: (key: string) => void;
  onSeek: (clientX: number, lanesLeft: number) => void;
  onDrag: (drag: Drag | null) => void;
  onDrop: (row: TrackRow, bars: number) => void;
}

/** Rows only change with the score, the zoom or a drag, never with the playhead. */
const Rows = memo(function Rows(p: RowsProps) {
  return (
    <div>
      {p.rows.map((row) => (
        <Row key={row.key} row={row} {...p} drag={p.dragging?.row === row.key ? p.dragging.bars : 0} />
      ))}
      {!p.rows.length && <div className="p-3 text-muted-foreground">No tracks to show.</div>}
    </div>
  );
});

function Row(p: RowsProps & { row: TrackRow; drag: number }) {
  const { row, px, rowH, phone } = p;
  const color = row.track != null ? trackColor(row.track) : GRUVBOX.gray;
  const selected = p.selectedKey === row.key;
  const isSilent = row.names.length > 0 && row.names.every((n) => p.silent.has(n));
  const isMuted = p.muted.has(row.key);
  const isSolo = p.soloed.has(row.key);
  const first = row.spans[0]?.[0] ?? 0;
  // A drag can't take the wait below 0.
  const min = row.wait ? -row.wait.value : 0;
  const shift = Math.max(min, p.drag);

  const lanes = useRef<HTMLDivElement>(null);
  const press = useRef<{ x: number; pointer: number; moved: boolean } | null>(null);
  /** Set by a drag's release, so the click that follows it does nothing. */
  const dropped = useRef(false);
  const click = (e: ReactMouseEvent) => {
    if (dropped.current) {
      dropped.current = false;
      return;
    }
    // Inspect the track and play from here.
    p.onSelect(row.path);
    if (lanes.current) p.onSeek(e.clientX, lanes.current.getBoundingClientRect().left);
  };

  const begin = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0 || !row.wait) return;
    // Touch scrolls the lanes; only the grip drags there.
    if (e.pointerType !== 'mouse' && !(e.target as HTMLElement).closest('[data-grip]')) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    press.current = { x: e.clientX, pointer: e.pointerId, moved: false };
  };
  const move = (e: ReactPointerEvent<HTMLElement>) => {
    const pr = press.current;
    if (!pr || pr.pointer !== e.pointerId) return;
    const dx = e.clientX - pr.x;
    if (!pr.moved && Math.abs(dx) < 4) return;
    pr.moved = true;
    const bars = Math.round(dx / px);
    if (bars !== p.dragging?.bars || p.dragging.row !== row.key) p.onDrag({ row: row.key, bars });
  };
  const end = (e: ReactPointerEvent<HTMLElement>, cancel = false) => {
    const pr = press.current;
    if (!pr || pr.pointer !== e.pointerId) return;
    press.current = null;
    p.onDrag(null);
    if (!pr.moved) return; // a click, handled by onClick
    dropped.current = true;
    window.setTimeout(() => (dropped.current = false), 0);
    if (!cancel) p.onDrop(row, Math.max(min, Math.round((e.clientX - pr.x) / px)));
  };

  return (
    <div
      className={cn('flex border-b border-border/60', selected && 'bg-accent/40')}
      style={{ height: rowH }}
      data-row={row.name}
    >
      <div
        className={cn(
          'sticky left-0 z-[15] flex shrink-0 items-center gap-0.5 border-r border-border pr-0.5',
          selected ? 'bg-accent' : 'bg-background',
        )}
        style={{ width: p.namesW }}
      >
        <button
          type="button"
          className={cn(
            'flex h-full min-w-0 flex-1 items-center gap-1.5 text-left hover:text-foreground',
            selected ? 'font-semibold text-foreground' : 'text-muted-foreground',
          )}
          style={{ paddingLeft: 6 + row.depth * (phone ? 8 : 12) }}
          title={`Inspect ${row.name}`}
          aria-pressed={selected}
          onClick={() => p.onSelect(row.path)}
        >
          <span className="size-2 shrink-0 rounded-full" style={{ background: color, opacity: isSilent ? 0.35 : 1 }} />
          <span className={cn('truncate', isSilent && 'line-through opacity-60')}>{row.name}</span>
        </button>
        {row.names.length > 0 && (
          <>
            <RowToggle on={isMuted} phone={phone} label="M" title={`Mute ${row.name} (preview only)`} onClick={() => p.onMute(row.key)} tone={GRUVBOX.red} />
            <RowToggle on={isSolo} phone={phone} label="S" title={`Solo ${row.name} (preview only)`} onClick={() => p.onSolo(row.key)} tone={GRUVBOX.yellow} />
          </>
        )}
      </div>
      <div
        ref={lanes}
        className="relative cursor-pointer"
        style={{ width: p.lanesW, ...p.grid }}
        onClick={(e) => {
          if (e.target === e.currentTarget) p.onSeek(e.clientX, e.currentTarget.getBoundingClientRect().left);
        }}
      >
        <div
          className={cn('absolute inset-y-0 left-0', row.wait && 'cursor-grab', p.drag && 'cursor-grabbing')}
          style={{ transform: shift ? `translateX(${shift * px}px)` : undefined, right: 0, pointerEvents: 'none' }}
        >
          {row.spans.map(([from, to]) => (
            <div
              key={from}
              className="absolute rounded-sm"
              style={{
                left: from * px,
                width: Math.max(1, (to - from) * px - (px > 6 ? 1 : 0)),
                top: phone ? 10 : 6,
                bottom: phone ? 10 : 6,
                background: withAlpha(color, isSilent ? 0.15 : selected ? 0.75 : 0.5),
                borderLeft: `2px solid ${withAlpha(color, isSilent ? 0.3 : 1)}`,
                pointerEvents: 'auto',
                touchAction: 'pan-x pan-y',
              }}
              title={row.wait ? `${row.name}: bars ${from + 1} to ${to}. Drag to move the entry (wait: ${row.wait.value})` : `${row.name}: bars ${from + 1} to ${to}`}
              onPointerDown={begin}
              onPointerMove={move}
              onPointerUp={(e) => end(e)}
              onPointerCancel={(e) => end(e, true)}
              onClick={click}
            />
          ))}
          {row.wait && row.spans.length > 0 && (
            // The entry grip: drags the track on touch, where the bars themselves scroll.
            <div
              data-grip=""
              className="absolute flex items-center justify-center"
              style={{
                // Before the entry, or just inside it on bar 1, where there is no room before.
                left: Math.max(0, first * px - (phone ? 22 : 10)),
                width: phone ? 22 : 10,
                top: 0,
                bottom: 0,
                cursor: 'ew-resize',
                touchAction: 'none',
                pointerEvents: 'auto',
              }}
              title={`Drag to change where ${row.name} comes in (wait: ${row.wait.value})`}
              onPointerDown={begin}
              onPointerMove={move}
              onPointerUp={(e) => end(e)}
              onPointerCancel={(e) => end(e, true)}
              onClick={click}
            >
              <span
                className="block h-3/5 w-1 rounded-full"
                style={{ background: `radial-gradient(circle, ${color} 1px, transparent 1.4px) 0 0 / 4px 4px` }}
              />
            </div>
          )}
          {p.drag !== 0 && row.wait && (
            <span
              className="absolute -top-px whitespace-nowrap rounded bg-popover px-1 font-mono text-[10px] text-popover-foreground shadow"
              style={{ left: first * px + 4 }}
            >
              wait {Math.max(0, row.wait.value + shift)}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

function RowToggle(p: { on: boolean; phone: boolean; label: string; title: string; tone: string; onClick: () => void }) {
  return (
    <button
      type="button"
      className={cn(
        'flex shrink-0 items-center justify-center rounded font-mono text-[10px] font-bold transition-colors',
        p.phone ? 'h-11 w-8' : 'h-6 w-6',
        p.on ? 'text-background' : 'text-muted-foreground hover:bg-accent hover:text-foreground',
      )}
      style={p.on ? { background: p.tone } : undefined}
      aria-pressed={p.on}
      title={p.title}
      onClick={p.onClick}
    >
      {p.label}
    </button>
  );
}


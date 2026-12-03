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
import type { CSSProperties, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, RefObject } from 'react';
import { Maximize2, Play, Repeat, ZoomIn, ZoomOut } from 'lucide-react';
import { sectionSpans } from '@play.yaml/core';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { VisualEditorProps, TrackPath } from './VisualEditor';
import { GRUVBOX, fgAlpha, trackColor, withAlpha } from './palette';
import { parseScore } from './parseScore';
import { setMutedTracks } from './player';
import { usePhone } from './usePhone';
import TimelineLanes from './TimelineLanes';
import Ruler from './TimelineRuler';
import Sections from './SectionsLane';
import {
  barPosition, barStart, labelEvery, mayChangeMeter, notePreview, silenced, trackRows, uniformBars, waitEdits, writtenBars,
} from './timelineModel';
import type { BarMap, NotePreview, TrackRow } from './timelineModel';

export interface TimelineProps extends VisualEditorProps {
  selected: TrackPath | null;
  /** Null deselects. */
  onSelect: (track: TrackPath | null) => void;
  /** Mute and solo, by row key (the track's path joined by NUL), owned by VisualEditor so the mixer shares them. */
  muted: ReadonlySet<string>;
  soloed: ReadonlySet<string>;
  setMuted: (update: (m: ReadonlySet<string>) => ReadonlySet<string>) => void;
  setSoloed: (update: (s: ReadonlySet<string>) => ReadonlySet<string>) => void;
  /** A bar of a track was picked (for the note editor). `bar` is 0-based. */
  onPickBar: (track: TrackPath, bar: number) => void;
}

const MIN_PX = 1.5;
const MAX_PX = 160;
const clampPx = (px: number) => Math.min(MAX_PX, Math.max(MIN_PX, px));

const keyOf = (path: TrackPath) => path.join('\u0000');

/** Below this many px per bar the notes can't be read, and a row shows plain bars. */
const NOTES_MIN_PX = 6;

function toggled(set: ReadonlySet<string>, key: string): ReadonlySet<string> {
  const next = new Set(set);
  if (!next.delete(key)) next.add(key);
  return next;
}

/** The bar picked for the Notes panel; a touch pick also shows a play button on it. */
interface Picked {
  key: string;
  bar: number;
  touch: boolean;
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
  // Each track's notes on the bar grid, for the region previews.
  const previews = useMemo(() => (song ? song.tracks.map((t) => notePreview(t, map)) : []), [song, map]);

  // ── mute and solo, preview only ────────────────────────────────────────
  const { muted, soloed, setMuted, setSoloed } = props;
  useEffect(() => setMutedTracks(silenced(rows, muted, soloed)), [rows, muted, soloed]);
  useEffect(() => () => setMutedTracks(new Set()), []);
  const onMute = useCallback((key: string) => setMuted((m) => toggled(m, key)), [setMuted]);
  const onSolo = useCallback((key: string) => setSoloed((s) => toggled(s, key)), [setSoloed]);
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
    setPicked(null);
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

  // ── picking a bar (for the Notes panel) and auditioning it ────────────
  const [picked, setPicked] = useState<Picked | null>(null);
  const { onPickBar, onAudition } = props;
  const pick = useCallback(
    (row: TrackRow, bar: number, touch: boolean) => {
      const at = Math.max(0, Math.min(bars - 1, bar));
      setPicked({ key: row.key, bar: at, touch });
      onPickBar(row.path, at);
    },
    [bars, onPickBar],
  );
  const audition = useCallback(
    (row: TrackRow, bar: number) => {
      const at = Math.max(0, Math.min(bars - 1, bar));
      onAudition(row.path, barStart(map, at), barStart(map, at + 1));
    },
    [bars, map, onAudition],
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

  const closeLanes = useCallback(() => onSelect(null), [onSelect]);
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
              setMuted(() => new Set());
              setSoloed(() => new Set());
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
              <Ruler map={map} px={px} every={every} height={rulerH} grid={grid} onSeek={seekAt} loopRange={props.loopRange} onLoopRange={props.onLoopRange} />
              {sections.length > 0 && <Sections spans={sections} px={px} top={rulerH} height={sectionH} onSeek={(bar) => onSeek(barStart(map, bar))} text={text} onEdit={onEdit} setStatus={setStatus} />}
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
            previews={previews}
            picked={picked}
            onPick={pick}
            onAudition={audition}
            scroller={scroller}
            viewW={viewW}
          />

          {/* Tempo and per-track curves (TimelineLanes.tsx). */}
          <TimelineLanes song={song} text={text} map={map} px={px} namesW={namesW} lanesW={lanesW} selected={selected} phone={phone} onClose={closeLanes} />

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
  /** Notes per compiled track, by index in `song.tracks`. */
  previews: NotePreview[];
  picked: Picked | null;
  onPick: (row: TrackRow, bar: number, touch: boolean) => void;
  onAudition: (row: TrackRow, bar: number) => void;
  scroller: RefObject<HTMLDivElement | null>;
  /** The scroller's width, so the previews redraw when it changes. */
  viewW: number;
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
  const preview = row.track != null ? p.previews[row.track] : undefined;
  const notesOn = !!preview?.count && px >= NOTES_MIN_PX;
  const pickedBar = p.picked?.key === row.key ? p.picked.bar : null;
  // Touch has no double-click: a play button on the picked bar stands in for it.
  const playButton = pickedBar != null && (phone || p.picked!.touch);
  const inset = phone ? 10 : 6;
  const playSize = phone ? 32 : 28;

  const lanes = useRef<HTMLDivElement>(null);
  const press = useRef<{ x: number; pointer: number; moved: boolean } | null>(null);
  /** Set by a drag's release, so the click that follows it does nothing. */
  const dropped = useRef(false);
  /** Whether the last press on the bars was a touch. */
  const touched = useRef(false);
  /** The bar under a pointer, as drawn (a drag's shift included). */
  const barOf = (clientX: number) =>
    lanes.current ? Math.floor((clientX - lanes.current.getBoundingClientRect().left) / px) - shift : 0;
  const click = (e: ReactMouseEvent) => {
    if (dropped.current) {
      dropped.current = false;
      return;
    }
    // Inspect the track, play from here and pick the bar for the Notes panel.
    p.onSelect(row.path);
    if (lanes.current) p.onSeek(e.clientX, lanes.current.getBoundingClientRect().left);
    p.onPick(row, barOf(e.clientX), touched.current);
  };
  const doubleClick = (e: ReactMouseEvent) => {
    if (dropped.current) return;
    p.onAudition(row, barOf(e.clientX));
  };

  const begin = (e: ReactPointerEvent<HTMLElement>) => {
    touched.current = e.pointerType !== 'mouse';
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
      data-picked-bar={pickedBar ?? undefined}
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
                top: inset,
                bottom: inset,
                // With the notes drawn on it, the bar steps back so they read.
                background: withAlpha(color, notesOn ? (isSilent ? 0.08 : selected ? 0.32 : 0.2) : isSilent ? 0.15 : selected ? 0.75 : 0.5),
                borderLeft: `2px solid ${withAlpha(color, isSilent ? 0.3 : 1)}`,
                pointerEvents: 'auto',
                touchAction: 'pan-x pan-y',
              }}
              title={
                `${row.name}: bars ${from + 1} to ${to}. Click a bar to pick it, double-click to hear it alone` +
                (row.wait ? `. Drag to move the entry (wait: ${row.wait.value})` : '')
              }
              onPointerDown={begin}
              onPointerMove={move}
              onPointerUp={(e) => end(e)}
              onPointerCancel={(e) => end(e, true)}
              onClick={click}
              onDoubleClick={doubleClick}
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
        {notesOn && preview && (
          <NotesCanvas
            preview={preview}
            px={px}
            shift={shift}
            color={color}
            faded={isSilent}
            top={inset + 2}
            height={rowH - 2 * inset - 4}
            scroller={p.scroller}
            namesW={p.namesW}
            lanesW={p.lanesW}
            viewW={p.viewW}
          />
        )}
        {pickedBar != null && (
          // Over the notes, and moving with a drag like the bars do.
          <div className="pointer-events-none absolute inset-y-0 left-0" style={{ right: 0, transform: shift ? `translateX(${shift * px}px)` : undefined }}>
            <div
              data-picked=""
              className="pointer-events-none absolute rounded-sm"
              style={{
                left: pickedBar * px,
                width: Math.max(2, px - (px > 6 ? 1 : 0)),
                top: inset - 2,
                bottom: inset - 2,
                boxShadow: `inset 0 0 0 1.5px ${fgAlpha(0.85)}`,
              }}
            />
            {playButton && (
              <button
                type="button"
                className="absolute z-[1] flex items-center justify-center rounded-full shadow"
                style={{
                  left: pickedBar * px + px / 2 - playSize / 2,
                  top: (rowH - playSize) / 2,
                  width: playSize,
                  height: playSize,
                  background: GRUVBOX.bg1,
                  color,
                  pointerEvents: 'auto',
                  border: `1px solid ${withAlpha(color, 0.8)}`,
                }}
                title={`Hear bar ${pickedBar + 1} of ${row.name} alone`}
                aria-label={`Hear bar ${pickedBar + 1} of ${row.name} alone`}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  p.onAudition(row, pickedBar);
                }}
              >
                <Play className="size-3.5" fill="currentColor" />
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * A track's notes inside its bars, a tiny piano roll: time across, pitch from
 * the track's lowest note to its highest. One canvas as wide as the visible
 * lanes, kept under the view as it scrolls, so a 300-bar score costs no more
 * than a short one.
 */
function NotesCanvas(p: {
  preview: NotePreview;
  px: number;
  shift: number;
  color: string;
  faded: boolean;
  top: number;
  height: number;
  scroller: RefObject<HTMLDivElement | null>;
  namesW: number;
  lanesW: number;
  viewW: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { preview, px, shift, color, faded, height, scroller, namesW, lanesW, viewW } = p;
  useEffect(() => {
    const el = scroller.current;
    const cv = ref.current;
    if (!el || !cv) return;
    let raf = 0;
    const draw = () => {
      raf = 0;
      const left = Math.min(el.scrollLeft, lanesW);
      const w = Math.max(0, Math.min(el.clientWidth - namesW, lanesW - left));
      const h = Math.max(1, height);
      const dpr = window.devicePixelRatio || 1;
      cv.style.left = `${left}px`;
      cv.style.width = `${w}px`;
      const cw = Math.round(w * dpr);
      const ch = Math.round(h * dpr);
      if (cv.width !== cw) cv.width = cw;
      if (cv.height !== ch) cv.height = ch;
      const ctx = cv.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = color;
      ctx.globalAlpha = faded ? 0.35 : 1;
      const { notes, count, low, high } = preview;
      const range = high - low;
      const noteH = Math.max(1.5, Math.min(4, h / (range + 1)));
      const gap = px > 12 ? 1 : 0;
      const off = shift * px - left;
      for (let i = 0; i < count; i++) {
        const x0 = notes[i * 3] * px + off;
        if (x0 > w) break; // in time order: the rest is off to the right
        const x1 = notes[i * 3 + 1] * px + off;
        if (x1 < 0) continue;
        const y = range > 0 ? ((high - notes[i * 3 + 2]) / range) * (h - noteH) : (h - noteH) / 2;
        ctx.fillRect(x0, y, Math.max(1, x1 - x0 - gap), noteH);
      }
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(draw);
    };
    draw();
    el.addEventListener('scroll', schedule, { passive: true });
    return () => {
      el.removeEventListener('scroll', schedule);
      cancelAnimationFrame(raf);
    };
  }, [preview, px, shift, color, faded, height, scroller, namesW, lanesW, viewW]);
  return (
    <canvas
      ref={ref}
      data-notes={preview.count}
      className="pointer-events-none absolute"
      style={{ top: p.top, height: Math.max(1, height), left: 0, width: 0 }}
    />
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


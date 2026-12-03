/**
 * TimelineLanes.tsx: lanes under the track rows, on the timeline's bar grid.
 * A tempo lane for the song. View only; lanesModel.ts works the curves out.
 *
 * Each curve is one SVG path: unlike a canvas, it has no width limit when a
 * long song is zoomed in, and the playhead never redraws it.
 */
import { memo, useMemo } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { CompiledSong } from '@play.yaml/core';
import type { TrackPath } from './VisualEditor';
import { barPosition, labelEvery } from './timelineModel';
import type { BarMap } from './timelineModel';
import { tempoCurve } from './lanesModel';
import type { Point } from './lanesModel';
import { GRUVBOX, fgAlpha } from './palette';

export interface TimelineLanesProps {
  song: CompiledSong | null;
  text: string;
  map: BarMap;
  /** Pixels per bar. */
  px: number;
  namesW: number;
  lanesW: number;
  selected: TrackPath | null;
  phone: boolean;
}

/** Printed values stay at least this far apart. */
const LABEL_PX = 28;

const bpmText = (bpm: number) => String(Math.round(bpm * 10) / 10);

/** The values to print, left to right, skipping any that would overlap. */
function spaced(dots: readonly Point[], x: (beat: number) => number): { at: number; value: number }[] {
  const out: { at: number; value: number }[] = [];
  for (const d of dots) {
    const at = x(d.beat);
    if (!out.length || at - out[out.length - 1].at >= LABEL_PX) out.push({ at, value: d.value });
  }
  return out;
}

const TimelineLanes = memo(function TimelineLanes(p: TimelineLanesProps) {
  const { song, map, px, phone } = p;
  const tempo = useMemo(() => (song ? tempoCurve(song.bpm, song.tempoMap, map.end) : null), [song, map]);
  const grid = useMemo<CSSProperties>(() => {
    const line = (step: number, alpha: number) =>
      `repeating-linear-gradient(90deg, ${fgAlpha(alpha)} 0 1px, transparent 1px ${step}px)`;
    return { backgroundImage: [line(px * labelEvery(px), 0.12), px >= 4 ? line(px, 0.06) : ''].filter(Boolean).join(', ') };
  }, [px]);

  if (!tempo) return null;
  const x = (beat: number) => barPosition(map, beat) * px;
  const tempoH = phone ? 32 : 24;
  let low = Infinity;
  let high = -Infinity;
  for (const point of tempo.points) {
    low = Math.min(low, point.value);
    high = Math.max(high, point.value);
  }
  const shared = { namesW: p.namesW, lanesW: p.lanesW, grid };

  return (
    <div>
      <Lane {...shared} name="tempo" height={tempoH} names={<span className="truncate">tempo</span>}>
        {/* The values sit above the line, which keeps to the lower part. */}
        <Line
          width={p.lanesW}
          height={tempoH}
          curve={tempo}
          x={x}
          y={(v) => (high > low ? tempoH - 3 - ((v - low) / (high - low)) * (tempoH - 17) : tempoH - 6)}
          color={GRUVBOX.fg3}
        />
        {spaced(tempo.dots, x).map((l) => (
          <Value key={l.at} left={l.at} text={bpmText(l.value)} />
        ))}
      </Lane>
    </div>
  );
});

export default TimelineLanes;

interface LaneProps {
  name: string;
  height: number;
  namesW: number;
  lanesW: number;
  grid: CSSProperties;
  names: ReactNode;
  children: ReactNode;
}

function Lane(p: LaneProps) {
  return (
    <div className="flex border-b border-border/60" style={{ height: p.height }} data-lane={p.name}>
      <div
        className="sticky left-0 z-[15] flex shrink-0 items-center gap-1.5 border-r border-border bg-background pl-1.5 pr-0.5 text-muted-foreground"
        style={{ width: p.namesW }}
      >
        {p.names}
      </div>
      <div className="relative overflow-hidden" style={{ width: p.lanesW, ...p.grid }}>
        {p.children}
      </div>
    </div>
  );
}

function Value(p: { left: number; text: string }) {
  return (
    <span className="pointer-events-none absolute top-px pl-1 font-mono text-[10px] leading-none text-foreground" style={{ left: p.left }}>
      {p.text}
    </span>
  );
}

/** A curve as a line, with a dot where each value is set. */
function Line(p: {
  width: number;
  height: number;
  curve: { points: Point[]; dots: Point[] };
  x: (beat: number) => number;
  y: (value: number) => number;
  color: string;
}) {
  const at = (point: Point) => `${p.x(point.beat).toFixed(1)} ${p.y(point.value).toFixed(1)}`;
  const { points, dots } = p.curve;
  if (!points.length) return null;
  const line = `M${points.map(at).join('L')}`;
  return (
    <svg className="pointer-events-none absolute inset-0" width={p.width} height={p.height} aria-hidden>
      <path data-curve="" d={line} fill="none" stroke={p.color} strokeWidth={1.5} strokeLinejoin="round" />
      <path d={dots.map((d) => `M${at(d)}h0`).join('')} stroke={p.color} strokeWidth={4} strokeLinecap="round" />
    </svg>
  );
}

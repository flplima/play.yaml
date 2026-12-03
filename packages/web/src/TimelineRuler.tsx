/**
 * TimelineRuler.tsx: the timeline's bar numbers. Click to seek; drag across
 * bars to set the practice loop.
 */
import { memo } from 'react';
import type { CSSProperties } from 'react';
import type { BarMap } from './timelineModel';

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

const Ruler = memo(function Ruler(p: RulerProps) {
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

export default Ruler;

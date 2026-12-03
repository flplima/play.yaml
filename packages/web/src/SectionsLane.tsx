/**
 * SectionsLane.tsx: the song's sections as coloured segments over the bars.
 * Click one to seek there.
 */
import { memo, useMemo } from 'react';
import type { SectionSpan, TextEdit } from '@play.yaml/core';
import { GRUVBOX, TRACK_COLORS, withAlpha } from './palette';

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

const Sections = memo(function Sections(p: SectionsLaneProps) {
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

export default Sections;

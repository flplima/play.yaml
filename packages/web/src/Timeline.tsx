/**
 * Timeline.tsx: the whole song at once. Sections as segments over a bar
 * ruler, one row per track, the playhead. (A stub until the timeline lands.)
 */
import type { VisualEditorProps, TrackPath } from './VisualEditor';

export interface TimelineProps extends VisualEditorProps {
  selected: TrackPath | null;
  onSelect: (track: TrackPath) => void;
}

export default function Timeline({ song, onSelect }: TimelineProps) {
  return (
    <div className="flex flex-col gap-1 p-3 text-xs text-muted-foreground">
      {song?.tracks.map((t) => (
        <button key={t.name} type="button" className="text-left" onClick={() => onSelect(['tracks', t.name])}>
          {t.name}
        </button>
      ))}
    </div>
  );
}

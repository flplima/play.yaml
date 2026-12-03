/**
 * Inspector.tsx: the selected track's props. (A stub until the inspector lands.)
 */
import type { TextEdit } from '@play.yaml/core';
import type { TrackPath } from './VisualEditor';

export interface InspectorProps {
  text: string;
  selected: TrackPath | null;
  onEdit: (edits: readonly TextEdit[]) => void;
  onReveal: (from: number, to: number) => void;
  setStatus: (message: string | null) => void;
}

export default function Inspector({ selected }: InspectorProps) {
  return (
    <div className="p-3 text-xs text-muted-foreground">
      {selected ? selected.join(' › ') : 'Select a track to see its props.'}
    </div>
  );
}

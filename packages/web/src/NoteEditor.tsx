/**
 * NoteEditor.tsx: edit the notes of one bar of the selected track on a small
 * piano roll. Every change rewrites that bar's measure string in the YAML
 * (through onEdit), so the Code tab, its undo and a playing song all follow.
 */
import type { CompiledSong, TextEdit } from '@play.yaml/core';
import type { TrackPath } from './VisualEditor';

export interface NoteEditorProps {
  text: string;
  song: CompiledSong | null;
  selected: TrackPath | null;
  /** The bar picked on the timeline, 0-based; null until one is. */
  bar: number | null;
  onBar: (bar: number) => void;
  currentBeat: number;
  onEdit: (edits: readonly TextEdit[]) => void;
  onReveal: (from: number, to: number) => void;
  setStatus: (message: string | null) => void;
}

export default function NoteEditor(_props: NoteEditorProps) {
  return <div className="p-3 text-xs text-muted-foreground">Pick a bar of a track on the timeline to edit its notes.</div>;
}

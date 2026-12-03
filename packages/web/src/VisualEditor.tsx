/**
 * VisualEditor.tsx: the Editor tab. A whole-song timeline on top and an
 * inspector for the selected track below, in the spirit of the anime.js
 * Editor: the YAML stays the only truth, and every control here writes back
 * the one value it changed (core's edit.ts), through the Code tab's editor.
 */
import { useState, type MutableRefObject } from 'react';
import type { CompiledSong, SourcePath, TextEdit } from '@play.yaml/core';
import type { PlaybackHandle } from './player';
import Timeline from './Timeline';
import Inspector from './Inspector';

export interface VisualEditorProps {
  /** The score as written: what the Code tab shows. */
  text: string;
  /** The last compile of `text`; null while it does not compile. */
  song: CompiledSong | null;
  currentBeat: number;
  playing: boolean;
  /** Whether the tab is showing: hidden tabs stay mounted, so skip work while false. */
  visible: boolean;
  playback: MutableRefObject<PlaybackHandle | null>;
  /** Change the score: one undo entry, and a playing song hears it. */
  onEdit: (edits: readonly TextEdit[]) => void;
  /** Move the playhead, in quarter-note beats. */
  onSeek: (beat: number) => void;
  /** Show a range of the text on the Code tab. */
  onReveal: (from: number, to: number) => void;
  setStatus: (message: string | null) => void;
}

/**
 * A track is addressed by its path in the document, as core's edit.ts takes
 * it: `[]` is the document itself (a track too), `['tracks', 'piano']` a
 * track, `['tracks', 'piano', 'tracks', 'left']` one nested in it.
 */
export type TrackPath = SourcePath;

export default function VisualEditor(props: VisualEditorProps) {
  const [selected, setSelected] = useState<TrackPath | null>(null);
  return (
    <div className="grid h-full min-h-0 grid-rows-[minmax(0,3fr)_minmax(0,2fr)] bg-background">
      <div className="min-h-0 overflow-hidden border-b border-border">
        <Timeline {...props} selected={selected} onSelect={setSelected} />
      </div>
      <div className="min-h-0 overflow-auto">
        <Inspector
          text={props.text}
          selected={selected}
          onEdit={props.onEdit}
          onReveal={props.onReveal}
          setStatus={props.setStatus}
        />
      </div>
    </div>
  );
}

/**
 * VisualEditor.tsx: the Editor tab. A whole-song timeline on top and an
 * inspector for the selected track below, in the spirit of the anime.js
 * Editor: the YAML stays the only truth, and every control here writes back
 * the one value it changed (core's edit.ts), through the Code tab's editor.
 */
import type { SwapLanding } from './swapFlash';
import { useEffect, useRef, useState, type KeyboardEvent, type MutableRefObject } from 'react';
import type { CompiledSong, SourcePath, TextEdit } from '@play.yaml/core';
import type { PlaybackHandle } from './player';
import Timeline from './Timeline';
import Inspector from './Inspector';
import Mixer from './Mixer';
import NoteEditor, { type NoteAi } from './NoteEditor';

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
  /** Undo (or redo) the last change in the Code tab's history, which holds this tab's edits too. */
  onUndo: (redo: boolean) => void;
  /** Where the last live edit landed, to flash that bar. */
  landing?: SwapLanding | null;
  /** The practice loop (1-based bars, inclusive), or null when off. */
  loopRange: { from: number; to: number } | null;
  /** Set the practice loop to these bars and turn it on; null turns it off. */
  onLoopRange: (range: { from: number; to: number } | null) => void;
  /** Play one track alone between two beats, then stop. */
  onAudition: (track: TrackPath, fromBeat: number, toBeat: number) => void;
  /** The Notes panel's AI menu; absent when AI is not configured. */
  ai?: NoteAi;
}

/** The panel under the timeline. */
export type BottomPanel = 'inspector' | 'mixer' | 'notes';

/**
 * A track is addressed by its path in the document, as core's edit.ts takes
 * it: `[]` is the document itself (a track too), `['tracks', 'piano']` a
 * track, `['tracks', 'piano', 'tracks', 'left']` one nested in it.
 */
export type TrackPath = SourcePath;

export default function VisualEditor(props: VisualEditorProps) {
  const [selected, setSelected] = useState<TrackPath | null>(null);
  const [panel, setPanel] = useState<BottomPanel>('inspector');
  const [bar, setBar] = useState<number | null>(null);
  // Listening only: shared by the timeline rows and the mixer.
  const [muted, setMuted] = useState<ReadonlySet<string>>(new Set());
  const [soloed, setSoloed] = useState<ReadonlySet<string>>(new Set());
  const onPickBar = (track: TrackPath, picked: number) => {
    setSelected(track);
    setBar(picked);
  };
  // Another score: its tracks are not this one's. A score that stops compiling
  // mid-edit keeps the selection, so only a new title counts.
  const title = useRef(props.song?.title);
  useEffect(() => {
    if (!props.song || props.song.title === title.current) return;
    title.current = props.song.title;
    setSelected(null);
    setBar(null);
  }, [props.song]);
  // Ctrl/Cmd+Z here reaches the same history as the Code tab. A text field keeps its own undo.
  const onKeyDown = (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const t = e.target as HTMLElement;
    if (t.closest('input, textarea, [contenteditable="true"]')) return;
    const key = e.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    e.preventDefault();
    props.onUndo(key === 'y' || e.shiftKey);
  };
  return (
    <div onKeyDown={onKeyDown} tabIndex={-1} className="grid h-full outline-none min-h-0 grid-rows-[minmax(0,3fr)_minmax(0,2fr)] bg-background">
      <div className="min-h-0 overflow-hidden border-b border-border">
        <Timeline
          {...props}
          selected={selected}
          onSelect={setSelected}
          muted={muted}
          soloed={soloed}
          setMuted={setMuted}
          setSoloed={setSoloed}
          onPickBar={onPickBar}
        />
      </div>
      <div className="flex min-h-0 flex-col">
        <div role="tablist" aria-label="Editor panel" className="flex shrink-0 gap-1 border-b border-border px-2 pt-1 text-xs">
          {([['inspector', 'Inspector'], ['mixer', 'Mixer'], ['notes', 'Notes']] as const).map(([id, label]) => (
            <button
              key={id}
              role="tab"
              aria-selected={panel === id}
              className={
                'rounded-t px-3 py-1.5 ' +
                (panel === id ? 'bg-accent font-semibold text-foreground' : 'text-muted-foreground hover:text-foreground')
              }
              onClick={() => setPanel(id)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="min-h-0 flex-1 overflow-auto">
          {panel === 'inspector' && (
            <Inspector
              text={props.text}
              song={props.song}
              selected={selected}
              onSelect={setSelected}
              onEdit={props.onEdit}
              onReveal={props.onReveal}
              setStatus={props.setStatus}
            />
          )}
          {panel === 'mixer' && (
            <Mixer
              text={props.text}
              song={props.song}
              selected={selected}
              onSelect={setSelected}
              onEdit={props.onEdit}
              setStatus={props.setStatus}
              muted={muted}
              soloed={soloed}
              setMuted={setMuted}
              setSoloed={setSoloed}
            />
          )}
          {panel === 'notes' && (
            <NoteEditor
              text={props.text}
              song={props.song}
              selected={selected}
              bar={bar}
              onBar={setBar}
              currentBeat={props.currentBeat}
              onEdit={props.onEdit}
              onReveal={props.onReveal}
              setStatus={props.setStatus}
              onAudition={props.onAudition}
              ai={props.ai}
            />
          )}
        </div>
      </div>
    </div>
  );
}

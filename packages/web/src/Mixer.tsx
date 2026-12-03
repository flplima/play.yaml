/**
 * Mixer.tsx: every track side by side: velocity, mute and solo. Velocity is
 * written to the score (core's edit.ts, through onEdit); mute and solo are
 * the timeline's, for listening only.
 */
import type { TextEdit } from '@play.yaml/core';
import type { TrackPath } from './VisualEditor';

export interface MixerProps {
  text: string;
  selected: TrackPath | null;
  onSelect: (track: TrackPath) => void;
  onEdit: (edits: readonly TextEdit[]) => void;
  setStatus: (message: string | null) => void;
  /** Row keys: a track's path joined by NUL, as the timeline keys them. */
  muted: ReadonlySet<string>;
  soloed: ReadonlySet<string>;
  setMuted: (update: (m: ReadonlySet<string>) => ReadonlySet<string>) => void;
  setSoloed: (update: (s: ReadonlySet<string>) => ReadonlySet<string>) => void;
}

export default function Mixer(_props: MixerProps) {
  return <div className="p-3 text-xs text-muted-foreground">Mixer: coming soon.</div>;
}

/**
 * TimelineLanes.tsx: lanes under the track rows, on the timeline's bar grid.
 * A tempo lane for the song, and curve lanes (dynamics hairpins, CC changes,
 * tempo ramps) for the selected track. View only.
 */
import type { CompiledSong } from '@play.yaml/core';
import type { TrackPath } from './VisualEditor';
import type { BarMap } from './timelineModel';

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

export default function TimelineLanes(_props: TimelineLanesProps) {
  return null;
}

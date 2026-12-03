/**
 * NoteEditor.tsx: edit the notes of one bar of the selected track on a small
 * piano roll. Every change rewrites that bar's measure string in the YAML
 * (through onEdit), so the Code tab, its undo and a playing song all follow.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, Code2, LoaderCircle, Play, Sparkles } from 'lucide-react';
import { applyEdits, compileDoc, midiToName, parseYamlWithSource } from '@play.yaml/core';
import type { CompiledSong, TextEdit, TimelineEvent } from '@play.yaml/core';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { BarAction } from '../../ai-proxy/src/contract';
import type { BarTarget } from './useAi';
import { cn } from '@/lib/utils';
import type { TrackPath } from './VisualEditor';
import { buildNoteSpans } from './noteSpans';
import type { BarSpan } from './noteSpans';
import { parseScore } from './parseScore';
import { listTracks, trackName } from './inspect';
import { GRUVBOX, trackColor, withAlpha } from './palette';
import { usePhone } from './usePhone';
import {
  barBlocks, barLeaves, fillRest, joinLeaf, measureEdit, namesOctave, restLeaf, spellNote, splitLeaf,
  transposeLeaf, writtenMidi,
} from './noteEdit';
import type { BarLeaf } from './noteEdit';

/** What the panel needs to offer AI on its bar. */
export interface NoteAi {
  busy: boolean;
  run: (action: BarAction, target: BarTarget) => void;
  /** The bar the panel shows, for the command palette; null when there is none. */
  onTarget: (target: BarTarget | null) => void;
}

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
  /** Play one track alone between two beats (the bar's Play button). */
  onAudition?: (track: TrackPath, fromBeat: number, toBeat: number) => void;
  ai?: NoteAi;
}

const samePath = (a: TrackPath | null, b: TrackPath | null) =>
  !!a && !!b && a.length === b.length && a.every((k, i) => String(k) === String(b[i]));
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const BLACK = new Set([1, 3, 6, 8, 10]);
const EPS = 1e-6;

/** A block as drawn: its sounding pitches (a chord has several) and whether it can be edited. */
interface Drawn {
  leaf: number;
  start: number;
  end: number;
  pitches: number[];
  editable: boolean;
  carried: boolean;
  label: string;
}

/** The events that start at `beat` (within a little), or the one still sounding there for a carried note. */
function eventsAt(timeline: TimelineEvent[], beat: number, span: number, carried: boolean): TimelineEvent[] {
  if (carried) {
    const ringing = timeline.filter((e) => e.time < beat - EPS && e.time + e.duration > beat - 0.01);
    return ringing.length ? [ringing[ringing.length - 1]] : [];
  }
  const tolerance = Math.min(0.1, span / 2);
  return timeline.filter((e) => Math.abs(e.time - beat) < tolerance);
}

export default function NoteEditor(props: NoteEditorProps) {
  const { text, song, onEdit, setStatus } = props;
  const phone = usePhone();
  const rowHeight = phone ? 32 : 20;

  // The track: the one selected on the timeline or in the Inspector, or picked here.
  const [own, setOwn] = useState<TrackPath | null>(props.selected);
  useEffect(() => {
    if (props.selected) setOwn(props.selected);
  }, [props.selected]);
  const doc = useMemo(() => {
    try {
      return parseScore(text).doc;
    } catch {
      return undefined;
    }
  }, [text]);
  const tracks = useMemo(
    () => (doc ? listTracks(doc).filter((t) => (t.path.length === 0 ? (doc as { play?: unknown }).play != null : true)) : []),
    [doc],
  );
  const track = tracks.find((t) => samePath(t.path, own))?.path ?? tracks.find((t) => t.path.length > 0)?.path ?? tracks[0]?.path ?? null;
  const key = track && track.length ? String(track[track.length - 1]) : undefined;
  const barIndex = props.bar ?? 0;

  const bars = useMemo(() => {
    const all: BarSpan[] = [];
    buildNoteSpans(text, (b) => all.push(b));
    return all.filter((b) => b.track === key);
  }, [text, key]);
  const beats = bars[0]?.beats ?? song?.measureBeats ?? 4;
  const indexOf = (b: BarSpan) => Math.round(b.startBeat / (b.beats ?? beats));
  const bar = bars.find((b) => indexOf(b) === barIndex) ?? null;
  const total = Math.max(
    song ? Math.round(song.lengthBeats / (song.measureBeats || beats)) : 0,
    ...bars.map((b) => indexOf(b) + 1),
    barIndex + 1,
  );

  const compiledIndex = song ? song.tracks.findIndex((t) => t.name === (key ?? (song.title || 'main'))) : -1;
  const timeline = compiledIndex >= 0 ? song!.tracks[compiledIndex].timeline : [];
  const color = trackColor(Math.max(0, compiledIndex));

  const measure = bar ? text.slice(bar.from, bar.to) : '';
  const leaves = useMemo(() => (bar ? barLeaves(measure, bar.beats ?? beats) : []), [bar, measure, beats]);

  // How the track writes its notes: with octaves (`e5`) or without (`e`, `e^`),
  // and how far its sound sits from the written pitch (octave, transpose).
  const frame = useMemo(() => {
    const offsets = { explicit: [] as number[], implicit: [] as number[] };
    let flats = 0;
    let sharps = 0;
    const read = (b: BarSpan) => {
      const ls = barLeaves(text.slice(b.from, b.to), b.beats ?? beats);
      for (const l of ls) {
        if (l.kind !== 'note') continue;
        const w = writtenMidi(l.core)!;
        if (/^_*[a-g]b/.test(l.core)) flats++;
        if (l.core.includes('#')) sharps++;
        const ev = eventsAt(timeline, b.startBeat + l.start, l.end - l.start, false);
        if (ev.length === 1) (namesOctave(l.core) ? offsets.explicit : offsets.implicit).push(ev[0].midi - w);
      }
    };
    if (bar) read(bar);
    const others = [...bars].sort((a, b) => Math.abs(indexOf(a) - barIndex) - Math.abs(indexOf(b) - barIndex));
    for (const b of others) {
      if (offsets.explicit.length + offsets.implicit.length >= 1) break;
      read(b);
    }
    const explicit = offsets.explicit.length >= offsets.implicit.length && (offsets.explicit.length > 0 || offsets.implicit.length === 0);
    const list = explicit ? offsets.explicit : offsets.implicit;
    return { explicit, offset: list[0] ?? 0, flats: flats > sharps };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, bar, bars, timeline, beats, barIndex]);

  const drawn: Drawn[] = useMemo(() => {
    if (!bar) return [];
    return barBlocks(leaves).map((blk) => {
      const leaf = leaves[blk.leaf];
      const ev = eventsAt(timeline, bar.startBeat + blk.start, blk.end - blk.start, blk.carried);
      let pitches = ev.map((e) => e.midi);
      if (leaf.kind === 'note' && !blk.carried) {
        // The compile may be a step behind the text: trust the text for a note name.
        const w = writtenMidi(leaf.core)!;
        if (pitches.length !== 1) pitches = [w + (namesOctave(leaf.core) === frame.explicit ? frame.offset : 0)];
      }
      return {
        leaf: blk.leaf, start: blk.start, end: blk.end, pitches,
        editable: leaf.kind === 'note' && !blk.carried, carried: blk.carried,
        label: blk.carried ? '_' : leaf.core,
      };
    });
  }, [bar, leaves, timeline, frame]);

  const [sel, setSel] = useState<number | null>(null);
  const [drag, setDrag] = useState<{ leaf: number; y: number; rows: number } | null>(null);
  useEffect(() => setSel(null), [key, barIndex]);
  const area = useRef<HTMLDivElement>(null);

  const pitches = drawn.flatMap((d) => d.pitches);
  const centre = 60 + frame.offset;
  let lo = pitches.length ? Math.min(...pitches) - 3 : centre - 6;
  let hi = pitches.length ? Math.max(...pitches) + 3 : centre + 6;
  if (hi - lo < 14) {
    const pad = Math.ceil((14 - (hi - lo)) / 2);
    lo -= pad;
    hi += pad;
  }
  lo = Math.max(0, lo);
  hi = Math.min(127, hi);
  const rows = Array.from({ length: hi - lo + 1 }, (_, i) => hi - i);
  const barBeats = bar?.beats ?? beats;
  const pct = (beat: number) => `${(beat / barBeats) * 100}%`;

  const { ai } = props;
  const target: BarTarget | null = bar && track ? { track: key ?? '', bar: barIndex + 1, from: bar.from, to: bar.to, measure } : null;
  const onTarget = ai?.onTarget;
  useEffect(() => {
    onTarget?.(target);
    return () => onTarget?.(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!onTarget, target?.track, target?.bar, target?.from, target?.to, target?.measure]);
  // The AI button is disabled while it waits and so drops focus: give it to the notes, where Ctrl+Z works.
  const wasBusy = useRef(false);
  useEffect(() => {
    if (wasBusy.current && !ai?.busy && document.activeElement === document.body) area.current?.focus({ preventScroll: true });
    wasBusy.current = !!ai?.busy;
  }, [ai?.busy]);

  /** Write a new measure string, if it still compiles. */
  const apply = (next: string | null, done: string, failed: string) => {
    if (!bar) return;
    if (next == null) {
      setStatus(failed);
      return;
    }
    if (next === measure) return;
    const edit = measureEdit(text, bar.from, bar.to, next);
    try {
      const { doc: d, source } = parseYamlWithSource(applyEdits(text, [edit]));
      compileDoc(d, { source });
    } catch (error) {
      setStatus(`Not changed: that would break the score (${message(error)})`);
      return;
    }
    onEdit([edit]);
    setStatus(done);
  };

  const selected = sel != null ? drawn.find((d) => d.leaf === sel) : undefined;
  const leafAt = (i: number): BarLeaf | undefined => leaves[i];
  const transpose = (i: number, semis: number) => {
    const before = leafAt(i)?.core;
    const next = transposeLeaf(measure, leaves, i, semis);
    const after = next != null ? barLeaves(next, barBeats)[i]?.core : undefined;
    apply(next, `${before} → ${after}`, 'Only a note name can move here: edit chords and degrees in the Code tab.');
  };
  const rest = (i: number) => apply(restLeaf(measure, leaves, i), `${leafAt(i)?.core} → rest`, 'Only a note can turn into a rest.');
  const split = (i: number) => apply(splitLeaf(measure, leaves, i), `Split ${leafAt(i)?.core}`, 'This note cannot be split here.');
  const join = (i: number) =>
    apply(joinLeaf(measure, leaves, i), `Joined ${leafAt(i)?.core} with the next note`, 'Only a note followed by another note can be joined.');
  const put = (i: number, midi: number) => {
    const core = spellNote(midi - frame.offset, { explicit: frame.explicit, flats: frame.flats });
    apply(fillRest(measure, leaves, i, core), `Put ${core} at beat ${fmtBeat(leaves[i].start)}`, 'Notes go in rests.');
    setSel(i);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const editable = drawn.filter((d) => d.editable);
    const at = editable.findIndex((d) => d.leaf === sel);
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      if (!editable.length) return;
      e.preventDefault();
      const next = at < 0 ? 0 : Math.max(0, Math.min(editable.length - 1, at + (e.key === 'ArrowLeft' ? -1 : 1)));
      setSel(editable[next].leaf);
      return;
    }
    if (sel == null || !selected?.editable) return;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      transpose(sel, (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 12 : 1));
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      rest(sel);
      setSel(null);
    } else if (e.key === 's' || e.key === 'S') {
      e.preventDefault();
      split(sel);
    } else if (e.key === 'j' || e.key === 'J') {
      e.preventDefault();
      join(sel);
    }
  };

  const onNoteDown = (e: PointerEvent, d: Drawn) => {
    setSel(d.leaf);
    area.current?.focus();
    if (!d.editable) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({ leaf: d.leaf, y: e.clientY, rows: 0 });
  };
  const onNoteMove = (e: PointerEvent) => {
    if (!drag) return;
    const r = Math.round((drag.y - e.clientY) / rowHeight);
    if (r !== drag.rows) setDrag({ ...drag, rows: r });
  };
  const onNoteUp = () => {
    if (!drag) return;
    if (drag.rows) transpose(drag.leaf, drag.rows);
    setDrag(null);
  };

  if (!doc) return <Hint>The score does not parse. Fix it in the Code tab to edit its notes.</Hint>;
  if (!track) return <Hint>This score has no track with notes to edit.</Hint>;

  const name = trackName(track);
  const playhead = bar && props.currentBeat >= bar.startBeat && props.currentBeat < bar.startBeat + barBeats
    ? props.currentBeat - bar.startBeat : null;

  return (
    <div className="flex flex-col gap-2 px-3 pb-2 text-xs">
      <div className="sticky top-0 z-10 -mx-3 flex flex-wrap items-center gap-2 border-b border-border bg-background px-3 py-1.5">
        <label className="flex items-center gap-1">
          <span className="sr-only">Track</span>
          <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: color }} />
          <select
            aria-label="Track"
            className="h-8 rounded border border-border bg-background px-1 text-xs"
            value={JSON.stringify(track)}
            onChange={(e) => setOwn(JSON.parse(e.target.value) as TrackPath)}
          >
            {tracks.map((t) => (
              <option key={JSON.stringify(t.path)} value={JSON.stringify(t.path)}>
                {' '.repeat(Math.max(0, t.depth - 1) * 2) + t.name}
              </option>
            ))}
          </select>
        </label>
        <div className="flex items-center">
          <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Previous bar" disabled={barIndex <= 0}
            onClick={() => props.onBar(barIndex - 1)}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="min-w-[5.5rem] text-center tabular-nums" aria-live="polite">Bar {barIndex + 1} of {total}</span>
          <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Next bar" disabled={barIndex + 1 >= total}
            onClick={() => props.onBar(barIndex + 1)}>
            <ChevronRight className="h-4 w-4" />
          </Button>
          {bar && own && props.onAudition && (
            <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Play this bar" title="Play this bar of this track alone"
              onClick={() => props.onAudition!(own, bar.startBeat, bar.startBeat + barBeats)}>
              <Play className="h-4 w-4" />
            </Button>
          )}
        </div>
        {bar && (
          <Button variant="ghost" size="sm" className="h-8 gap-1 px-2 font-mono text-xs" title="Show this bar in the Code tab"
            onClick={() => props.onReveal(bar.from, bar.to)}>
            <Code2 className="h-3.5 w-3.5" /> <span aria-label="Bar text">{measure}</span>
          </Button>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-1">
          {ai && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="h-8 gap-1 px-2 text-xs" title="Let AI rewrite this bar"
                  disabled={ai.busy || !target || !song}>
                  {ai.busy ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                  AI
                  <ChevronDown className="h-3.5 w-3.5 opacity-50" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {([['vary', 'Vary'], ['simplify', 'Simplify'], ['ornament', 'Ornament']] as const).map(([action, label]) => (
                  <DropdownMenuItem key={action} onSelect={() => target && ai.run(action, target)}>
                    {label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <ActionButton label="Down an octave" text="−8va" disabled={!selected?.editable} onClick={() => transpose(sel!, -12)} />
          <ActionButton label="Down a semitone" text="↓" disabled={!selected?.editable} onClick={() => transpose(sel!, -1)} />
          <ActionButton label="Up a semitone" text="↑" disabled={!selected?.editable} onClick={() => transpose(sel!, 1)} />
          <ActionButton label="Up an octave" text="+8va" disabled={!selected?.editable} onClick={() => transpose(sel!, 12)} />
          <ActionButton label="Make it a rest" text="Rest" disabled={!selected?.editable} onClick={() => { rest(sel!); setSel(null); }} />
          <ActionButton label="Split the note" text="Split" disabled={!selected?.editable} onClick={() => split(sel!)} />
          <ActionButton label="Join with the next note" text="Join" disabled={!selected?.editable} onClick={() => join(sel!)} />
        </div>
      </div>

      {!bar ? (
        <p className="py-4 text-muted-foreground">
          {name} has nothing written in bar {barIndex + 1}. Pick another bar, or write it in the Code tab.
        </p>
      ) : (
        <div className="flex select-none rounded border border-border" style={{ touchAction: drag ? 'none' : undefined }}>
          <div className="w-11 shrink-0 border-r border-border" aria-hidden>
            {rows.map((m) => (
              <div key={m} style={{ height: rowHeight, background: BLACK.has(m % 12) ? GRUVBOX.bg0H : GRUVBOX.bg2 }}
                className={cn('flex items-center justify-end pr-1 text-[10px] leading-none', m % 12 === 0 ? 'text-foreground' : 'text-muted-foreground')}>
                {midiToName(m).toLowerCase()}
              </div>
            ))}
          </div>
          <div
            ref={area}
            role="grid"
            aria-label={`Notes of ${name}, bar ${barIndex + 1}`}
            tabIndex={0}
            onKeyDown={onKeyDown}
            className="relative min-w-0 flex-1 outline-none focus-visible:ring-1 focus-visible:ring-ring"
            style={{ height: rows.length * rowHeight }}
          >
            {rows.map((m, r) => (
              <div key={m} className="absolute inset-x-0" aria-hidden
                style={{ top: r * rowHeight, height: rowHeight, background: BLACK.has(m % 12) ? GRUVBOX.bg0S : GRUVBOX.bg0, borderBottom: `1px solid ${withAlpha(GRUVBOX.fg, m % 12 === 0 ? 0.15 : 0.05)}` }} />
            ))}
            {Array.from({ length: Math.ceil(barBeats) }, (_, b) => (
              <div key={b} className="absolute inset-y-0 w-px" aria-hidden style={{ left: pct(b), background: withAlpha(GRUVBOX.fg, b === 0 ? 0.2 : 0.1) }} />
            ))}
            {leaves.map((l, i) => l.kind === 'rest' && rows.map((m, r) => (
              <button
                key={`${i}-${m}`}
                type="button"
                aria-label={`Put ${midiToName(m)} at beat ${fmtBeat(l.start)}`}
                className="absolute hover:bg-[color:var(--hover)] focus-visible:bg-[color:var(--hover)]"
                style={{ left: pct(l.start), width: pct(l.end - l.start), top: r * rowHeight, height: rowHeight, ['--hover' as string]: withAlpha(color, 0.3) }}
                onClick={() => put(i, m)}
              />
            )))}
            {drawn.flatMap((d) => d.pitches.map((p, k) => {
              const shift = drag?.leaf === d.leaf ? drag.rows : 0;
              const r = hi - Math.max(lo, Math.min(hi, p + shift));
              const isSel = sel === d.leaf;
              return (
                <button
                  key={`${d.leaf}-${k}`}
                  type="button"
                  aria-label={`${d.editable ? 'Note' : 'Read-only'} ${d.label}, beat ${fmtBeat(d.start)}`}
                  aria-pressed={isSel}
                  title={
                    d.carried ? 'Held over from the bar before'
                      : d.editable ? `${d.label}: drag up or down, or select and use ↑/↓`
                        : `${d.label}: chords, degrees and drum hits are read-only here; edit them in the Code tab`
                  }
                  className={cn('absolute overflow-hidden whitespace-nowrap rounded-sm px-1 text-left text-[10px] font-semibold leading-none',
                    d.editable ? 'cursor-ns-resize' : 'cursor-default')}
                  style={{
                    left: `calc(${pct(d.start)} + 1px)`, width: `calc(${pct(d.end - d.start)} - 2px)`,
                    top: r * rowHeight + 1, height: rowHeight - 2,
                    background: d.editable ? color : withAlpha(GRUVBOX.gray, 0.55),
                    color: GRUVBOX.bg0H,
                    outline: isSel ? `2px solid ${GRUVBOX.fg}` : undefined,
                    touchAction: d.editable ? 'none' : undefined,
                    zIndex: 1,
                  }}
                  onPointerDown={(e) => onNoteDown(e, d)}
                  onPointerMove={onNoteMove}
                  onPointerUp={onNoteUp}
                  onPointerCancel={() => setDrag(null)}
                >
                  {k === 0 ? d.label : ''}
                </button>
              );
            }))}
            {playhead != null && (
              <div className="pointer-events-none absolute inset-y-0 w-0.5" aria-hidden style={{ left: pct(playhead), background: GRUVBOX.yellow, zIndex: 2 }} />
            )}
          </div>
        </div>
      )}
      <p className="text-muted-foreground">
        {selected && !selected.editable
          ? selected.carried
            ? 'This note is held over from the bar before: edit it there.'
            : 'Chords, degrees and drum hits are read-only here: edit them in the Code tab.'
          : phone
            ? 'Drag a note up or down; tap a rest to put a note in it.'
            : 'Drag a note up or down, or select it and press ↑/↓ (Shift: an octave). Delete makes it a rest; click a rest to put a note there. S splits a note, J joins it with the next.'}
      </p>
    </div>
  );
}

const fmtBeat = (beat: number) => String(Math.round((beat + 1) * 100) / 100);

function ActionButton({ label, text, disabled, onClick }: { label: string; text: string; disabled: boolean; onClick: () => void }) {
  return (
    <Button variant="outline" size="sm" className="h-8 min-w-8 px-2 text-xs" aria-label={label} title={label} disabled={disabled} onClick={onClick}>
      {text}
    </Button>
  );
}

function Hint({ children }: { children: string }) {
  return <div className="p-3 text-xs text-muted-foreground">{children}</div>;
}

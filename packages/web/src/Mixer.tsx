/**
 * Mixer.tsx: every track side by side: velocity, mute and solo. Velocity is
 * written to the score (core's edit.ts, through onEdit); mute and solo are
 * the timeline's, for listening only.
 */
import { useMemo, useRef } from 'react';
import { ArrowUpToLine } from 'lucide-react';
import { removeKey, setValue } from '@play.yaml/core';
import type { CompiledSong, TextEdit } from '@play.yaml/core';
import { cn } from '@/lib/utils';
import type { TrackPath } from './VisualEditor';
import { GRUVBOX as g, trackColor, withAlpha } from './palette';
import { parseScore } from './parseScore';
import { numberSpec } from './scrubValue';
import type { NumberSpec } from './scrubValue';
import { controlOf, effectiveProps, listTracks, originText, trackLooks, trackName } from './inspect';
import type { EffectiveProp, TrackLook } from './inspect';
import { useTurn } from './Knob';

export interface MixerProps {
  text: string;
  /** The last compile, for the colours and what mute and solo reach. */
  song?: CompiledSong | null;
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

const keyOf = (path: TrackPath) => path.join('\u0000');

function toggled(set: ReadonlySet<string>, key: string): ReadonlySet<string> {
  const next = new Set(set);
  if (!next.delete(key)) next.add(key);
  return next;
}

function tryParse(text: string) {
  try {
    return parseScore(text);
  } catch {
    return undefined;
  }
}

interface StripData {
  key: string;
  path: TrackPath;
  name: string;
  /** 0 is the song itself, 1 a track, more a nested one. */
  depth: number;
  look: TrackLook | undefined;
  /** Undefined for a track only a section declares: it has nowhere to write a velocity. */
  velocity: EffectiveProp | undefined;
}

export default function Mixer(props: MixerProps) {
  const { text, selected, onSelect, onEdit, setStatus, muted, soloed, setMuted, setSoloed } = props;
  const parsed = tryParse(text);
  const doc = parsed?.doc;
  // The last compile there was: strips keep their colours while the score is mid-edit.
  const compiled = useRef(props.song);
  if (props.song) compiled.current = props.song;
  const song = compiled.current;

  const strips = useMemo((): StripData[] => {
    if (!doc) return [];
    const looks = trackLooks(song, doc);
    const out: StripData[] = listTracks(doc).map((t) => {
      const key = keyOf(t.path);
      const velocity = effectiveProps(doc, t.path)?.props.find((p) => p.key === 'velocity');
      return { key, ...t, look: looks.get(key), velocity };
    });
    const listed = new Set(out.map((s) => s.key));
    for (const [key, look] of looks) {
      if (!listed.has(key)) out.push({ key, path: look.path, name: look.name, depth: 1, look, velocity: undefined });
    }
    return out;
  }, [doc, song]);

  if (!parsed) {
    return <p className="p-3 text-xs text-muted-foreground">The score does not parse. Fix it in the Code tab to mix its tracks.</p>;
  }

  const write = (strip: StripData, make: () => TextEdit[]) => {
    try {
      onEdit(make());
    } catch (error) {
      setStatus(`Could not change velocity on ${strip.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  const selectedKey = selected ? keyOf(selected) : null;

  return (
    // w-0 + min-w-full: many strips scroll here instead of widening the editor.
    <div role="group" aria-label="Mixer" className="flex h-full min-h-48 w-0 min-w-full overflow-x-auto overscroll-x-contain">
      {strips.map((strip) => (
        <Strip
          key={strip.key}
          strip={strip}
          selected={strip.key === selectedKey}
          muted={muted.has(strip.key)}
          soloed={soloed.has(strip.key)}
          onSelect={() => onSelect(strip.path)}
          onMute={() => setMuted((m) => toggled(m, strip.key))}
          onSolo={() => setSoloed((s) => toggled(s, strip.key))}
          onVelocity={(value) => write(strip, () => setValue(text, [...strip.path, 'velocity'], value))}
          onInherit={() => write(strip, () => removeKey(text, [...strip.path, 'velocity']))}
        />
      ))}
    </div>
  );
}

interface StripProps {
  strip: StripData;
  selected: boolean;
  muted: boolean;
  soloed: boolean;
  onSelect: () => void;
  onMute: () => void;
  onSolo: () => void;
  onVelocity: (value: number) => void;
  onInherit: () => void;
}

function Strip(p: StripProps) {
  const { strip } = p;
  const { look } = strip;
  const color = look?.track != null ? trackColor(look.track) : g.gray;
  const control = strip.velocity ? controlOf(strip.velocity) : undefined;
  const nested = strip.depth > 1;
  const parent = nested ? trackName(strip.path.slice(0, -2)) : '';
  const origin = strip.velocity ? originText(strip.velocity) || 'own' : 'in sections';

  return (
    <div
      data-strip={strip.name}
      className={cn('flex w-20 shrink-0 flex-col items-center border-r border-border/60 pb-1', p.selected && 'bg-accent/40')}
      style={nested ? { background: p.selected ? undefined : withAlpha(g.bg0H, 0.7) } : undefined}
    >
      <div className="h-1 w-full shrink-0" style={{ background: color }} />
      <button
        type="button"
        onClick={p.onSelect}
        aria-pressed={p.selected}
        title={`Inspect ${strip.name}`}
        className={cn(
          'flex h-9 w-full shrink-0 flex-col items-center justify-center px-1 text-xs leading-tight hover:bg-accent',
          p.selected ? 'font-semibold text-foreground' : 'text-muted-foreground',
        )}
      >
        <span className="max-w-full truncate">{strip.name}</span>
        {nested && <span className="max-w-full truncate text-[9px] font-normal text-muted-foreground">↳ in {parent}</span>}
      </button>
      {control && strip.velocity ? (
        <Fader
          label={`${strip.name} velocity`}
          path={strip.path}
          value={control.value}
          own={control.own}
          locked={control.locked}
          origin={origin}
          color={color}
          onCommit={p.onVelocity}
          onReset={p.onInherit}
        />
      ) : (
        <div className="min-h-24 flex-1" />
      )}
      <div className="flex h-8 shrink-0 items-center">
        {control?.own && (
          // Double-click does the same; this is the way that needs no mouse.
          <button
            type="button"
            onClick={p.onInherit}
            title="Inherit: remove velocity from this track"
            aria-label={`Inherit ${strip.name} velocity`}
            className="flex h-8 w-full items-center justify-center rounded px-2 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <ArrowUpToLine className="size-3.5" />
          </button>
        )}
        {!control?.own && <span className="max-w-20 truncate px-1 text-[10px] text-muted-foreground/80">{origin}</span>}
      </div>
      <div className="flex h-8 shrink-0 gap-1">
        {look && look.names.length > 0 && (
          <>
            <Toggle on={p.muted} label="M" title={`Mute ${strip.name} (preview only)`} tone={g.red} onClick={p.onMute} />
            <Toggle on={p.soloed} label="S" title={`Solo ${strip.name} (preview only)`} tone={g.yellow} onClick={p.onSolo} />
          </>
        )}
      </div>
    </div>
  );
}

interface FaderProps {
  label: string;
  path: TrackPath;
  value: number | undefined;
  own: boolean;
  locked: string | undefined;
  origin: string;
  color: string;
  onCommit: (value: number) => void;
  onReset: () => void;
}

/** A drag moves the cap by as far as the pointer went, so a tap never jumps the value. */
function Fader({ label, path, value, own, locked, origin, color, onCommit, onReset }: FaderProps) {
  const spec = numberSpec([...path, 'velocity']) as NumberSpec;
  const min = spec.min ?? 1;
  const max = spec.max ?? 127;
  const disabled = locked !== undefined;
  const { shown, turning, ref, handlers } = useTurn({
    value: value ?? min,
    spec,
    disabled,
    steps: (_dx, dy, element) => Math.round((-dy / Math.max(1, element.clientHeight)) * (max - min)),
    onCommit,
    onReset: own ? onReset : undefined,
  });
  const percent = Math.max(0, Math.min(1, (shown - min) / (max - min))) * 100;
  const lit = own || turning;
  const empty = value === undefined && !turning;

  return (
    <>
      <div className="flex min-h-24 w-full flex-1 justify-center py-2">
        <div
          ref={ref}
          role="slider"
          tabIndex={disabled ? -1 : 0}
          aria-label={label}
          aria-orientation="vertical"
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={empty ? undefined : shown}
          aria-valuetext={`${empty ? 'not a number' : shown}, ${origin}`}
          aria-disabled={disabled || undefined}
          title={locked ?? `Drag up or down.${own ? ' Double-click to inherit.' : ` Inherited (${origin}).`}`}
          // pan-x: a sideways swipe still scrolls the strips.
          className={cn(
            'relative h-full w-10 touch-pan-x select-none rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            disabled ? 'cursor-not-allowed opacity-40' : 'cursor-ns-resize',
          )}
          {...handlers}
        >
          <div className="absolute inset-y-0 left-1/2 w-1.5 -translate-x-1/2 rounded-full" style={{ background: g.bg2 }} />
          {!empty && (
            <>
              <div
                className="absolute bottom-0 left-1/2 w-1.5 -translate-x-1/2 rounded-full"
                style={{ height: `${percent}%`, background: color, opacity: lit ? 1 : 0.35 }}
              />
              <div
                className="absolute left-1/2 h-4 w-8 -translate-x-1/2 translate-y-1/2 rounded border"
                style={{
                  bottom: `${percent}%`,
                  background: lit ? g.fg3 : g.bg1,
                  borderColor: lit ? g.fg : g.bg4,
                }}
              >
                <div className="absolute inset-x-1 top-1/2 h-px" style={{ background: lit ? g.bg0 : g.gray }} />
              </div>
            </>
          )}
        </div>
      </div>
      <span
        data-value=""
        className={cn('shrink-0 font-mono text-xs tabular-nums', turning ? 'text-primary' : own ? 'text-foreground' : 'text-muted-foreground')}
      >
        {empty ? '—' : shown}
      </span>
    </>
  );
}

function Toggle(p: { on: boolean; label: string; title: string; tone: string; onClick: () => void }) {
  return (
    <button
      type="button"
      className={cn(
        'flex size-8 items-center justify-center rounded font-mono text-xs font-bold transition-colors',
        p.on ? 'text-background' : 'bg-secondary text-muted-foreground hover:bg-accent hover:text-foreground',
      )}
      style={p.on ? { background: p.tone } : undefined}
      aria-pressed={p.on}
      title={p.title}
      onClick={p.onClick}
    >
      {p.label}
    </button>
  );
}

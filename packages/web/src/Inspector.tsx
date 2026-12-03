/**
 * Inspector.tsx: the selected track's props, each with the value the compiler
 * uses and where it comes from. Own values are bright and editable; inherited
 * and default ones are dimmed, and a pencil makes them the track's own. Every
 * change writes one value back into the YAML (core's edit.ts). The four
 * knobs on top (Knob.tsx) write the same way.
 */
import { useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ArrowUpToLine, ChevronDown, ChevronRight, Pencil, RotateCcw } from 'lucide-react';
import { parseYamlWithSource, removeKey, setValue } from '@play.yaml/core';
import type { CompiledSong, ScalarValue, SourcePath, TextEdit } from '@play.yaml/core';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { parseScore } from './parseScore';
import { numberSpec } from './scrubValue';
import {
  RARE_PROPS, TEXT_PROPS, effectiveProps, formatValue, isNewScore, knownValues, listTracks, originText, ownValue,
  sameValue, trackLooks, trackName,
} from './inspect';
import type { EffectiveProp, TrackPath } from './inspect';
import { NumberField, TextField } from './InspectorFields';
import { SmartKnobs } from './Knob';
import { GRUVBOX, trackColor } from './palette';

export interface InspectorProps {
  text: string;
  selected: TrackPath | null;
  onEdit: (edits: readonly TextEdit[]) => void;
  onReveal: (from: number, to: number) => void;
  setStatus: (message: string | null) => void;
  /** Pick a track: the list shown with nothing selected, and the path above the props. */
  onSelect?: (track: TrackPath) => void;
  /** The last compile, for the track's colour. */
  song?: CompiledSong | null;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const isScalar = (v: unknown): v is string | number => typeof v === 'string' || typeof v === 'number';
const samePath = (a: SourcePath, b: SourcePath) => a.length === b.length && a.every((k, i) => String(k) === String(b[i]));

/** Parse a text, or undefined when it does not parse. */
function tryParse(text: string, cached: boolean) {
  try {
    return cached ? parseScore(text) : parseYamlWithSource(text);
  } catch {
    return undefined;
  }
}

/**
 * The text as the score was loaded, for the changed marks. It moves on only
 * when the text is replaced by another score (see `isNewScore`), never on an
 * edit, so a value changed by hand in the Code tab is marked too.
 */
function useBaseline(text: string): string {
  const base = useRef(text);
  const prev = useRef(text);
  if (prev.current !== text) {
    if (isNewScore(prev.current, text)) base.current = text;
    prev.current = text;
  }
  return base.current;
}

export default function Inspector({ text, selected, onEdit, onReveal, setStatus, onSelect, song }: InspectorProps) {
  const parsed = tryParse(text, true);
  const baseline = useBaseline(text);
  const baseDoc = useMemo(() => tryParse(baseline, false)?.doc, [baseline]);
  const [moreOpen, setMoreOpen] = useState(false);
  /** A prop with no value being given one: its field shows, empty. */
  const [adding, setAdding] = useState<string | null>(null);
  // The last compile there was: the colours stay while the score is mid-edit.
  const compiled = useRef(song);
  if (song) compiled.current = song;
  const looks = useMemo(() => trackLooks(compiled.current, parsed?.doc), [compiled.current, parsed?.doc]);

  if (!parsed) {
    return <Hint>The score does not parse. Fix it in the Code tab to inspect its tracks.</Hint>;
  }
  const { doc } = parsed;
  const inspection = selected ? effectiveProps(doc, selected) : undefined;

  if (!selected || !inspection) {
    return (
      <div className="px-4 py-3">
        <h2 className="text-sm font-semibold">Inspector</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          {selected ? `No track "${trackName(selected)}" in this score. ` : ''}
          {onSelect ? 'Pick a track, here or on the timeline.' : 'Pick a track on the timeline.'}
        </p>
        {onSelect && <TrackList doc={doc} onSelect={onSelect} />}
      </div>
    );
  }

  const path = selected;
  const name = trackName(path);
  const at = (key: string): SourcePath => [...path, key];

  /** Run an edit, reporting a refusal on the status line instead of throwing. */
  const write = (key: string, make: () => TextEdit[]) => {
    try {
      onEdit(make());
    } catch (error) {
      setStatus(`Could not change ${key} on ${name}: ${message(error)}`);
    }
  };
  const put = (key: string, value: ScalarValue) => write(key, () => setValue(text, at(key), value));
  const inherit = (key: string) => write(key, () => removeKey(text, at(key)));
  const reveal = (key: string) => {
    // The parse is the one already made of this text: no second parse to find it.
    const range = parsed.source.value(at(key)) ?? parsed.source.key(at(key));
    if (range) onReveal(range.start.offset, Math.max(range.end.offset, range.start.offset));
  };

  const rowOf = (p: EffectiveProp) => {
    const now = ownValue(doc, path, p.key);
    const was = baseDoc ? ownValue(baseDoc, path, p.key) : now;
    const changed = now.present !== was.present || !sameValue(now.value, was.value);
    const revert = !changed ? undefined
      : !was.present ? () => inherit(p.key)
      : isScalar(was.value) ? () => put(p.key, was.value as ScalarValue)
      : undefined;
    return (
      <PropRow
        key={p.key}
        prop={p}
        path={path}
        adding={adding === p.key}
        changed={changed}
        wasText={was.present ? formatValue(was.value) : 'not set'}
        onPut={(value) => {
          setAdding(null);
          put(p.key, value);
        }}
        onAdd={() => setAdding(p.key)}
        onCancelAdd={() => setAdding(null)}
        onInherit={() => inherit(p.key)}
        onReveal={() => reveal(p.via === 'set' ? 'set' : p.key)}
        onRevert={revert}
      />
    );
  };

  const track = looks.get(path.join('\u0000'))?.track;
  const color = track != null ? trackColor(track) : GRUVBOX.fg3;

  const main = inspection.props.filter((p) => !RARE_PROPS.has(p.key));
  const more = inspection.props.filter((p) => RARE_PROPS.has(p.key));
  const moreOwn = more.filter((p) => p.origin === 'own' && !p.via).length;

  return (
    <div className="px-4 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="text-sm font-semibold">
          <Breadcrumb path={path} onSelect={onSelect} />
        </h2>
        <span className="text-[11px] text-muted-foreground">
          <span className="text-foreground">own</span> · inherited · default
        </span>
      </div>
      {inspection.problems.map((p) => (
        <p key={p} className="mt-1 text-[11px] text-destructive">{p} (skipped here)</p>
      ))}
      <Children doc={doc} path={path} onSelect={onSelect} />
      <SmartKnobs
        key={path.join('\u0000')}
        props={inspection.props}
        path={path}
        color={color}
        onPut={put}
        onInherit={inherit}
      />
      <div className="mt-2 divide-y divide-border/60">{main.map(rowOf)}</div>
      <button
        type="button"
        onClick={() => setMoreOpen(!moreOpen)}
        aria-expanded={moreOpen}
        className="mt-2 flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
      >
        {moreOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        more
        {moreOwn > 0 && <span className="text-foreground">({moreOwn} set here)</span>}
      </button>
      {moreOpen && <div className="divide-y divide-border/60">{more.map(rowOf)}</div>}
    </div>
  );
}

function Hint({ children }: { children: ReactNode }) {
  return <div className="px-4 py-3 text-xs text-muted-foreground">{children}</div>;
}

function TrackList({ doc, onSelect }: { doc: unknown; onSelect: (track: TrackPath) => void }) {
  return (
    <ul className="mt-2 space-y-0.5">
      {listTracks(doc).map((t) => (
        <li key={t.path.join('\u0000')}>
          <button
            type="button"
            onClick={() => onSelect(t.path)}
            style={{ paddingLeft: `${t.depth * 14 + 8}px` }}
            className="flex h-8 w-full items-center rounded-md pr-2 text-left text-xs hover:bg-accent"
          >
            {t.name}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** song › hands › left, each part a link up when tracks can be picked. */
function Breadcrumb({ path, onSelect }: { path: TrackPath; onSelect?: (track: TrackPath) => void }) {
  const parts: TrackPath[] = [[]];
  for (let i = 2; i <= path.length; i += 2) parts.push(path.slice(0, i));
  return (
    <span className="flex flex-wrap items-center gap-1">
      {parts.map((p, i) => {
        const last = i === parts.length - 1;
        return (
          <span key={i} className="flex items-center gap-1">
            {i > 0 && <span className="text-muted-foreground">›</span>}
            {last || !onSelect ? (
              <span className={cn(!last && 'font-normal text-muted-foreground')}>{trackName(p)}</span>
            ) : (
              <button type="button" className="font-normal text-muted-foreground hover:text-foreground" onClick={() => onSelect(p)}>
                {trackName(p)}
              </button>
            )}
          </span>
        );
      })}
    </span>
  );
}

/** The tracks right inside this one, to step down to. */
function Children({ doc, path, onSelect }: { doc: unknown; path: TrackPath; onSelect?: (track: TrackPath) => void }) {
  if (!onSelect) return null;
  const kids = listTracks(doc).filter((t) => t.path.length === path.length + 2 && samePath(t.path.slice(0, path.length), path));
  if (!kids.length) return null;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
      tracks:
      {kids.map((k) => (
        <button key={k.name} type="button" onClick={() => onSelect(k.path)} className="rounded border border-border px-1.5 py-0.5 hover:bg-accent hover:text-foreground">
          {k.name}
        </button>
      ))}
    </div>
  );
}

interface PropRowProps {
  prop: EffectiveProp;
  path: TrackPath;
  adding: boolean;
  changed: boolean;
  wasText: string;
  onPut: (value: ScalarValue) => void;
  onAdd: () => void;
  onCancelAdd: () => void;
  onInherit: () => void;
  onReveal: () => void;
  onRevert?: () => void;
}

function PropRow({ prop: p, path, adding, changed, wasText, onPut, onAdd, onCancelAdd, onInherit, onReveal, onRevert }: PropRowProps) {
  // Written as the key on this track: the only values a field can rewrite.
  const own = p.origin === 'own' && !p.via;
  const spec = numberSpec([...path, p.key]);
  const text = TEXT_PROPS.has(p.key);
  const shown = p.value === undefined ? p.note ?? '' : formatValue(p.value);
  const toValue = (typed: string): ScalarValue => {
    const n = Number(typed);
    // `kit: 808` stays a number, as it is usually written.
    return (spec || p.key === 'kit') && typed.trim() !== '' && Number.isFinite(n) ? n : typed;
  };

  let field: ReactNode;
  if (own && spec && typeof p.value === 'number') {
    field = <NumberField value={p.value} spec={spec} label={p.key} onCommit={onPut} />;
  } else if (own && text && isScalar(p.value)) {
    field = <TextField value={String(p.value)} label={p.key} options={knownValues(p.key, p.value)} onCommit={(t) => onPut(toValue(t))} />;
  } else if (adding) {
    field = (
      <TextField
        value=""
        label={p.key}
        placeholder={shown || p.key}
        options={knownValues(p.key, p.value)}
        autoFocus
        onCommit={(t) => onPut(toValue(t))}
        onCancel={onCancelAdd}
      />
    );
  } else {
    field = (
      <span
        className={cn('min-w-0 flex-1 truncate px-2 font-mono text-xs', own || p.origin === 'own' ? 'text-foreground' : 'text-muted-foreground')}
        title={shown}
      >
        {shown || '—'}
      </span>
    );
  }

  // A pencil writes the shown value as this track's own; with no value to
  // write, it opens an empty field instead.
  const canWrite = !own && !(p.origin === 'own' && p.via === 'set');
  const override = canWrite && !adding && (isScalar(p.value) ? () => onPut(p.value as ScalarValue) : spec || text || p.value === undefined ? onAdd : undefined);
  const origin = originText(p);

  return (
    <div className="flex min-h-9 items-center gap-2 py-1">
      <div className="flex w-28 shrink-0 flex-col leading-tight sm:w-36">
        {p.origin === 'own' ? (
          <button type="button" onClick={onReveal} title="Show in the Code tab" className="truncate text-left text-xs font-medium text-foreground hover:underline">
            {p.key}
          </button>
        ) : (
          <span className="truncate text-xs text-muted-foreground">{p.key}</span>
        )}
        {origin && <span className="truncate text-[10px] text-muted-foreground/80">{origin}</span>}
      </div>
      <div className="flex min-w-0 flex-1 items-center">{field}</div>
      <div className="flex shrink-0 items-center gap-0.5">
        {changed && (
          <Button
            variant="ghost"
            size="icon"
            className="relative"
            disabled={!onRevert}
            onClick={onRevert}
            title={onRevert ? `Changed since the score was loaded. Revert to ${wasText}` : `Changed since the score was loaded (was ${wasText})`}
            aria-label={`Revert ${p.key}`}
          >
            <span className="absolute right-1 top-1 size-1.5 rounded-full bg-primary" />
            <RotateCcw />
          </Button>
        )}
        {own ? (
          <Button variant="ghost" size="icon" onClick={onInherit} title="Inherit: remove it from this track" aria-label={`Inherit ${p.key}`}>
            <ArrowUpToLine />
          </Button>
        ) : override ? (
          <Button variant="ghost" size="icon" onClick={override} title="Set it on this track" aria-label={`Set ${p.key} here`}>
            <Pencil />
          </Button>
        ) : (
          <span className="size-7" />
        )}
      </div>
    </div>
  );
}

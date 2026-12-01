import type { ReactNode } from 'react';
import { Gauge, Repeat } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Toggle } from '@/components/ui/toggle';
import { cn } from '@/lib/utils';
import { SPEEDS } from './transport';

interface Props {
  /** Bars in the song: the limit of the loop range. */
  bars: number;
  speed: number;
  onSpeedChange: (speed: number) => void;
  loopOn: boolean;
  onLoopOnChange: (on: boolean) => void;
  /** 1-based, inclusive. */
  from: number;
  to: number;
  onRangeChange: (from: number, to: number) => void;
  /** Bigger targets, for a thumb. */
  large?: boolean;
}

const label = (s: number) => `${s}×`;

/** Playback speed and a loop over chosen bars: both preview-only, never in the score or an export. */
export default function PracticeControls(p: Props) {
  const h = p.large ? 'h-11' : 'h-8';
  const clamp = (n: number) => Math.min(p.bars, Math.max(1, Math.round(n) || 1));
  const field = (id: 'from' | 'to', value: number) => (
    <input
      type="number"
      inputMode="numeric"
      min={1}
      max={p.bars}
      value={value}
      aria-label={id === 'from' ? 'Loop from bar' : 'Loop to bar'}
      title={id === 'from' ? 'First bar of the loop' : 'Last bar of the loop'}
      onChange={(e) => {
        const n = clamp(e.target.valueAsNumber);
        if (id === 'from') p.onRangeChange(n, Math.max(n, p.to));
        else p.onRangeChange(Math.min(n, p.from), n);
      }}
      className={cn(
        'w-14 rounded-md border border-border bg-background px-2 text-center font-mono text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        h,
      )}
    />
  );
  return (
    <div role="group" aria-label="Practice" className={cn('flex flex-wrap items-center gap-2', p.large && 'gap-3')}>
      <ToggleGroup
        type="single"
        value={String(p.speed)}
        onValueChange={(v) => v && p.onSpeedChange(Number(v))}
        aria-label="Playback speed"
        title="Playback speed (preview only, not in the exports)"
      >
        {SPEEDS.map((s) => (
          <ToggleGroupItem key={s} value={String(s)} aria-label={`${label(s)} speed`} className={cn('font-mono', h, p.large && 'px-4 text-sm')}>
            {label(s)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Toggle
          pressed={p.loopOn}
          onPressedChange={p.onLoopOnChange}
          variant="outline"
          aria-label="Loop bars"
          title="Loop the bars from … to …"
          className={cn('gap-1.5 px-2.5 text-xs data-[state=on]:bg-primary/20 data-[state=on]:text-primary', h)}
        >
          <Repeat className="size-3.5" />
          Bars
        </Toggle>
        {field('from', p.from)}
        <span aria-hidden="true">to</span>
        {field('to', p.to)}
      </div>
    </div>
  );
}

/**
 * The desktop header's door to the practice controls: one button, so the
 * header stays one row, that says what is on (a speed, a loop) at a glance.
 */
export function PracticeMenu(p: { speed: number; loopOn: boolean; from: number; to: number; children: ReactNode }) {
  const active = [p.speed !== 1 ? label(p.speed) : '', p.loopOn ? `bars ${p.from}–${p.to}` : ''].filter(Boolean);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant={active.length ? 'secondary' : undefined}
          aria-label="Practice"
          title="Practice: playback speed and a loop over chosen bars"
          className={cn(active.length && 'text-primary')}
        >
          <Gauge />
          <span className={cn(!active.length && 'max-lg:hidden')}>{active.length ? active.join(' · ') : 'Practice'}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-auto p-3">
        {p.children}
      </PopoverContent>
    </Popover>
  );
}

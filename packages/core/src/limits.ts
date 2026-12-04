/**
 * limits.ts: how big a score may get. Scores arrive from share links and from
 * other services, so a typo or a hostile file must end in an error, never in a
 * frozen tab. Every limit sits far above what a real score reaches, and is
 * checked before the memory it guards is allocated.
 */

/** Expanded play list entries on one track (repeats unrolled), and the last bar number. */
export const MAX_TRACK_BARS = 20_000;
/** Notes, control changes and tempo changes in a whole song. */
export const MAX_SONG_EVENTS = 500_000;
/** Characters of bar text in a whole song, repeats unrolled, plus a little for each entry. */
export const MAX_SONG_CHARS = 4_000_000;
/** Characters in one written bar. */
export const MAX_BAR_CHARS = 10_000;
/** The longest measure, in quarter-note beats. */
export const MAX_MEASURE_BEATS = 256;
/** The longest `over N` ramp, in bars. */
export const MAX_RAMP_BARS = 1_000;
/** `steps:` of one generator. */
export const MAX_GENERATOR_STEPS = 1_024;
/** `octaves:` of an arpeggio. */
export const MAX_ARP_OCTAVES = 11;
/** Notes in one chord, and entries in a generator's list. */
export const MAX_CHORD_NOTES = 256;
/** Brackets inside brackets. */
export const MAX_NESTING = 32;
/** Characters in one `set:` clause. */
export const MAX_CLAUSE_CHARS = 200;
/** Warnings kept per track; the rest are dropped. */
export const MAX_WARNINGS = 1_000;

/** What one compile has used up so far. */
export interface Budget {
  events: number;
  chars: number;
}

export const newBudget = (): Budget => ({ events: 0, chars: 0 });

/** Count `count` events about to be made. */
export function spendEvents(budget: Budget, count: number): void {
  budget.events += count;
  if (!(budget.events <= MAX_SONG_EVENTS)) {
    throw new Error(`This song needs too many events; the limit is ${MAX_SONG_EVENTS} events per song.`);
  }
}

/** Count `count` characters of expanded bar text. */
export function spendChars(budget: Budget, count: number): void {
  budget.chars += count;
  if (budget.chars > MAX_SONG_CHARS) {
    throw new Error(`This song unrolls to too much text; the limit is ${MAX_SONG_CHARS} characters of bars per song.`);
  }
}

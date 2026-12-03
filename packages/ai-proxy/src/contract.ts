/**
 * The AI proxy's HTTP contract, shared by the proxy and the studio.
 * Every request also carries a reCAPTCHA token for its action.
 */

/** Limits the proxy enforces on what the studio sends. */
export const LIMITS = {
  /** Characters of score text. */
  score: 20_000,
  /** Characters of one bar's measure string. */
  measure: 300,
  /** Compile errors sent with a fix request. */
  errors: 5,
  /** Lines one fix edit may replace or write. */
  editLines: 40,
  /** Edits in one fix. */
  edits: 5,
} as const;

/** One compile error, as the studio shows it (1-based line). */
export interface ScoreError {
  line: number;
  message: string;
}

/** POST /v1/fix: make the score compile, changing as little as possible. */
export interface FixRequest {
  score: string;
  errors: ScoreError[];
  recaptcha: string;
}

/** Replace lines fromLine..toLine (1-based, inclusive) with `text` (its own lines, no trailing newline); an empty `text` deletes them. */
export interface LineEdit {
  fromLine: number;
  toLine: number;
  text: string;
}

export interface FixResponse {
  edits: LineEdit[];
  /** One short sentence: what was wrong and what changed. */
  note: string;
  budgetLeft: number;
}

export type BarAction = 'vary' | 'simplify' | 'ornament';

/** POST /v1/bar: rewrite one bar of one track. */
export interface BarRequest {
  score: string;
  /** The track's name (its key under `tracks:`), or "" for a song-level play. */
  track: string;
  /** 1-based bar number. */
  bar: number;
  /** The bar's measure string as written (without quotes). */
  measure: string;
  action: BarAction;
  recaptcha: string;
}

export interface BarResponse {
  /** The new measure string, same length in beats, without quotes. */
  measure: string;
  note: string;
  budgetLeft: number;
}

/** GET /v1/status */
export interface StatusResponse {
  enabled: boolean;
  /** Share of today's AI budget left, 0 to 1. */
  budgetLeft: number;
}

/** Every non-2xx answer. */
export interface ErrorResponse {
  error: 'bad_request' | 'forbidden' | 'rate_limited' | 'budget_spent' | 'disabled' | 'upstream';
  message: string;
}

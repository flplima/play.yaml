/**
 * budget.ts: what a Claude call cost, and how much of today's budget is left.
 */
import { MAX_TOKENS } from './claude';

/**
 * Claude Haiku 5.5 prices, in micro-dollars per token (= dollars per million
 * tokens). Input $0.10/M, output $0.50/M; a cache write costs 1.25× input and
 * a cache read 0.1× input. (Prompts over 100K tokens cost more, but a request
 * here is capped far below that: the reference plus a 20,000-character score.)
 */
export const HAIKU_RATES = {
  input: 0.1,
  output: 0.5,
  cacheWrite: 0.1 * 1.25,
  cacheRead: 0.1 * 0.1,
} as const;

/**
 * Input tokens one call may use, a generous bound: the reference is about
 * 15K tokens, a 20,000-character score at most about 25K, and a retry adds
 * the first answer.
 */
export const MAX_INPUT_TOKENS = 50_000;

/**
 * What a request reserves from today's budget before it calls Claude, in
 * micro-dollars: the worst case of two calls, every input token at the
 * dearest input rate (a cache write) plus MAX_TOKENS of output each.
 */
export const RESERVE_MICRO_USD = 2 * (MAX_INPUT_TOKENS * HAIKU_RATES.cacheWrite + MAX_TOKENS * HAIKU_RATES.output);

/** The token counts of a response's `usage`; the cache fields may be null. */
export interface UsageLike {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
}

/** What one response cost, in micro-dollars (fractional). */
export function costMicroUsd(usage: UsageLike): number {
  return (
    usage.input_tokens * HAIKU_RATES.input +
    usage.output_tokens * HAIKU_RATES.output +
    (usage.cache_creation_input_tokens ?? 0) * HAIKU_RATES.cacheWrite +
    (usage.cache_read_input_tokens ?? 0) * HAIKU_RATES.cacheRead
  );
}

/** The UTC day a budget document is keyed by: YYYY-MM-DD. */
export function budgetDay(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

/** Share of the budget left, 0 to 1. A zero budget is always spent. */
export function budgetLeft(spentMicroUsd: number, dailyBudgetUsd: number): number {
  const budget = dailyBudgetUsd * 1e6;
  if (budget <= 0) return 0;
  return Math.min(1, Math.max(0, 1 - spentMicroUsd / budget));
}

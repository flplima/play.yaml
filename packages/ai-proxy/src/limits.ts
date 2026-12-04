/**
 * limits.ts: request validation against the contract, and per-IP rate limits.
 */
import { LIMITS } from './contract';
import type { BarAction, BarRequest, FixRequest, ScoreError } from './contract';

/** Bytes of request body the proxy reads. */
export const MAX_BODY_BYTES = 64 * 1024;

/** Requests one IP may make. In memory, per instance: with at most 2 instances that's fine. */
export const RATE = { perHour: 10, perDay: 30 } as const;

const MAX_RECAPTCHA = 4000;
const MAX_ERROR_MESSAGE = 500;
const MAX_TRACK = 100;
const ACTIONS: readonly BarAction[] = ['vary', 'simplify', 'ornament'];

/** A request that doesn't match the contract; the message goes back to the client. */
export class BadRequest extends Error {}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function str(body: Record<string, unknown>, key: string, max: number, min = 1): string {
  const v = body[key];
  if (typeof v !== 'string') throw new BadRequest(`"${key}" must be a string.`);
  if (v.length < min || v.length > max) throw new BadRequest(`"${key}" must be ${min} to ${max} characters.`);
  return v;
}

function int(body: Record<string, unknown>, key: string, min: number, max: number): number {
  const v = body[key];
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
    throw new BadRequest(`"${key}" must be a whole number from ${min} to ${max}.`);
  }
  return v;
}

/** Only the contract's fields are kept; anything else in the body is ignored. */
export function parseFix(body: unknown): FixRequest {
  if (!isObject(body)) throw new BadRequest('The body must be a JSON object.');
  const score = str(body, 'score', LIMITS.score);
  const recaptcha = str(body, 'recaptcha', MAX_RECAPTCHA);
  const raw = body.errors;
  if (!Array.isArray(raw) || raw.length > LIMITS.errors) {
    throw new BadRequest(`"errors" must be a list of at most ${LIMITS.errors}.`);
  }
  const lines = score.split('\n').length;
  const errors: ScoreError[] = raw.map((e) => {
    if (!isObject(e)) throw new BadRequest('Each error must be an object.');
    return { line: int(e, 'line', 1, lines), message: str(e, 'message', MAX_ERROR_MESSAGE) };
  });
  return { score, errors, recaptcha };
}

export function parseBar(body: unknown): BarRequest {
  if (!isObject(body)) throw new BadRequest('The body must be a JSON object.');
  const action = body.action;
  if (typeof action !== 'string' || !ACTIONS.includes(action as BarAction)) {
    throw new BadRequest(`"action" must be one of ${ACTIONS.join(', ')}.`);
  }
  const measure = str(body, 'measure', LIMITS.measure);
  if (/[\n\r]/.test(measure)) throw new BadRequest('"measure" must be one line.');
  return {
    score: str(body, 'score', LIMITS.score),
    track: str(body, 'track', MAX_TRACK, 0),
    bar: int(body, 'bar', 1, 100_000),
    measure,
    action: action as BarAction,
    recaptcha: str(body, 'recaptcha', MAX_RECAPTCHA),
  };
}

/** Sliding one-hour and one-day windows per key (an IP). */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>();
  private lastSweep = 0;

  constructor(
    private readonly perHour = RATE.perHour,
    private readonly perDay = RATE.perDay,
  ) {}

  /** Counts the hit if it is allowed; false when the key is over either limit. */
  take(key: string, now: number): boolean {
    this.sweep(now);
    const dayAgo = now - 86_400_000;
    const hourAgo = now - 3_600_000;
    const times = (this.hits.get(key) ?? []).filter((t) => t > dayAgo);
    const lastHour = times.filter((t) => t > hourAgo).length;
    if (times.length >= this.perDay || lastHour >= this.perHour) {
      this.hits.set(key, times);
      return false;
    }
    times.push(now);
    this.hits.set(key, times);
    return true;
  }

  /** Drop keys with nothing in the last day, at most once an hour. */
  private sweep(now: number): void {
    if (now - this.lastSweep < 3_600_000) return;
    this.lastSweep = now;
    for (const [key, times] of this.hits) {
      if (!times.some((t) => t > now - 86_400_000)) this.hits.delete(key);
    }
  }
}

/**
 * The client's IP: the last X-Forwarded-For entry. Cloud Run's front end
 * appends the address it saw to whatever the client sent, so only the last
 * entry can be trusted; the ones before it are the client's to make up.
 */
export function clientIp(forwardedFor: string | undefined, socketAddress: string | undefined): string {
  const last = forwardedFor?.split(',').pop()?.trim();
  return last || socketAddress || 'unknown';
}

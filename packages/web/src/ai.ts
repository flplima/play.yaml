/**
 * ai.ts: the client of the AI proxy (packages/ai-proxy). Where it lives, the
 * reCAPTCHA token each request carries, and what to say when it says no. With
 * no proxy configured the studio shows no AI control at all.
 */
import type {
  BarRequest, BarResponse, ErrorResponse, FixRequest, FixResponse,
} from '../../ai-proxy/src/contract';

/** What the deploy workflow holds until the proxy is set up: the same as unset. */
const PLACEHOLDER = 'REPLACE_AFTER_SETUP';
/** Overrides the build's proxy URL: for the tests and for development. */
const URL_OVERRIDE = 'play-yaml:ai-url';
/** A request that hangs is given up on. */
const TIMEOUT_MS = 45_000;

const configured = (value: string | null | undefined): string | null => {
  const v = value?.trim();
  return v && v !== PLACEHOLDER ? v : null;
};

/** The proxy's base URL, or null: localStorage (tests, dev) over the build's `VITE_AI_URL`. */
export function aiUrl(): string | null {
  const url = configured(localStorage.getItem(URL_OVERRIDE)) ?? configured(import.meta.env.VITE_AI_URL);
  return url ? url.replace(/\/+$/, '') : null;
}

export type AiFailure = ErrorResponse['error'] | 'network';

export class AiError extends Error {
  constructor(readonly code: AiFailure) {
    super(code);
  }
}

const FAILURES: Record<AiFailure, string> = {
  rate_limited: 'AI is busy: try again in a while',
  budget_spent: 'AI is resting until tomorrow (daily budget spent)',
  disabled: 'AI is off for now',
  forbidden: "AI couldn't verify you're human: reload and try again",
  bad_request: "AI couldn't take this request",
  upstream: "AI didn't answer",
  network: "AI didn't answer",
};

/** The status line for a failed request. */
export const failureMessage = (error: unknown): string =>
  FAILURES[error instanceof AiError ? error.code : 'network'] ?? FAILURES.upstream;

interface Grecaptcha {
  enterprise: {
    ready: (then: () => void) => void;
    execute: (key: string, options: { action: string }) => Promise<string>;
  };
}

let recaptcha: Promise<Grecaptcha> | null = null;

/** Google's script, fetched the first time AI is used; a failed load is tried again next time. */
function loadRecaptcha(key: string): Promise<Grecaptcha> {
  recaptcha ??= new Promise<Grecaptcha>((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      recaptcha = null;
      script.remove();
      reject(new AiError('forbidden'));
    };
    script.src = `https://www.google.com/recaptcha/enterprise.js?render=${encodeURIComponent(key)}`;
    script.async = true;
    script.onload = () => {
      const g = (window as unknown as { grecaptcha?: Grecaptcha }).grecaptcha;
      if (g) g.enterprise.ready(() => resolve(g));
      else fail();
    };
    script.onerror = fail;
    document.head.append(script);
  });
  return recaptcha;
}

/** A token for `action`; empty without a site key (the real proxy rejects that, tests mock it). */
async function token(action: 'fix' | 'bar'): Promise<string> {
  const key = configured(import.meta.env.VITE_RECAPTCHA_KEY);
  if (!key) return '';
  try {
    const g = await loadRecaptcha(key);
    return await g.enterprise.execute(key, { action });
  } catch {
    throw new AiError('forbidden');
  }
}

/** Settle with `promise`, or reject as soon as `signal` aborts. */
function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(new DOMException('Aborted', 'AbortError'));
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
    promise.then(resolve, reject);
  });
}

async function post(path: string, action: 'fix' | 'bar', body: object, signal: AbortSignal): Promise<unknown> {
  const base = aiUrl();
  if (!base) throw new AiError('disabled');
  const give = new AbortController();
  const stop = () => give.abort();
  signal.addEventListener('abort', stop, { once: true });
  if (signal.aborted) stop();
  const timer = window.setTimeout(stop, TIMEOUT_MS);
  try {
    const recaptchaToken = await abortable(token(action), give.signal);
    const response = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...body, recaptcha: recaptchaToken }),
      signal: give.signal,
    });
    const answer: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const code = (answer as Partial<ErrorResponse> | null)?.error;
      throw new AiError(code && code in FAILURES ? code : 'upstream');
    }
    return answer;
  } catch (error) {
    // The caller's own cancel passes through as it is.
    if (signal.aborted || error instanceof AiError) throw error;
    throw new AiError('network');
  } finally {
    window.clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}

export async function requestFix(body: Omit<FixRequest, 'recaptcha'>, signal: AbortSignal): Promise<FixResponse> {
  const answer = (await post('/v1/fix', 'fix', body, signal)) as Partial<FixResponse> | null;
  if (!answer || !Array.isArray(answer.edits)) throw new AiError('upstream');
  return answer as FixResponse;
}

export async function requestBar(body: Omit<BarRequest, 'recaptcha'>, signal: AbortSignal): Promise<BarResponse> {
  const answer = (await post('/v1/bar', 'bar', body, signal)) as Partial<BarResponse> | null;
  if (!answer || typeof answer.measure !== 'string') throw new AiError('upstream');
  return answer as BarResponse;
}

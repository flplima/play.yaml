/**
 * app.ts: the proxy's routes as one function from request to response, with
 * every outside call (Claude, Google Cloud, the clock, the log) injected.
 * server.ts wires it to node:http.
 */
import { createHash, randomBytes } from 'node:crypto';
import { RESERVE_MICRO_USD, budgetDay, budgetLeft, costMicroUsd } from './budget';
import { checkBar, checkFix } from './check';
import type { Checked } from './check';
import { BAR_SCHEMA, FIX_SCHEMA, barPrompt, fixPrompt, retryPrompt } from './claude';
import type { Answer, Ask } from './claude';
import type { Config } from './config';
import type { BarResponse, ErrorResponse, FixResponse, StatusResponse } from './contract';
import type { Gcp } from './gcp';
import { BadRequest, RateLimiter, parseBar, parseFix } from './limits';

export interface AppRequest {
  method: string;
  /** The path, without the query string. */
  path: string;
  headers: Record<string, string | undefined>;
  /** The body as text; undefined when it was over the size limit. */
  body: string | undefined;
  /** The client's IP (last X-Forwarded-For entry, see clientIp). */
  ip: string;
}

export interface AppResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

export interface Deps {
  config: Config;
  gcp: Gcp;
  ask: Ask;
  now?: () => number;
  log?: (line: Record<string, unknown>) => void;
  limiter?: RateLimiter;
}

/** Lowest reCAPTCHA score a request may have. */
export const MIN_RECAPTCHA_SCORE = 0.5;

/** How long GET /v1/status trusts the spend it last read, in ms. */
export const STATUS_CACHE_MS = 10_000;

/**
 * What one request has cost so far. `reserved` was taken from `day`'s
 * budget before Claude was called; `keep` means a call failed midway and
 * Anthropic may have billed it, so the reservation stays spent.
 */
interface Cost {
  micro: number;
  reserved: number;
  day: string;
  keep: boolean;
}

class HttpError extends Error {
  constructor(readonly status: number, readonly code: ErrorResponse['error'], message: string) {
    super(message);
  }
}

const SALT = randomBytes(16);
/** An IP as the logs show it: a salted hash, the salt new each process. */
export function ipHash(ip: string): string {
  return createHash('sha256').update(SALT).update(ip).digest('hex').slice(0, 12);
}

export function createApp(deps: Deps): (req: AppRequest) => Promise<AppResponse> {
  const { config, gcp, ask } = deps;
  const now = deps.now ?? Date.now;
  const log = deps.log ?? ((line) => console.log(JSON.stringify(line)));
  const limiter = deps.limiter ?? new RateLimiter();

  const json = (status: number, body: unknown, headers: Record<string, string> = {}): AppResponse => ({
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
    body: JSON.stringify(body),
  });

  const corsHeaders = (origin: string): Record<string, string> => ({
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  });

  const budgetMicro = config.dailyBudgetUsd * 1e6;
  const hostnames = new Set(config.allowedOrigins.map((origin) => {
    try {
      return new URL(origin).hostname;
    } catch {
      return '';
    }
  }).filter(Boolean));

  /** The last spend read or written, so status doesn't read Firestore on every call. */
  let known: { day: string; spent: number; at: number } | undefined;
  const remember = (day: string, spent: number) => {
    known = { day, spent, at: now() };
  };

  async function spentToday(): Promise<number> {
    const day = budgetDay(now());
    const spent = await gcp.spentMicroUsd(day);
    remember(day, spent);
    return spent;
  }

  async function spentTodayCached(): Promise<number> {
    const day = budgetDay(now());
    if (known && known.day === day && now() - known.at < STATUS_CACHE_MS) return known.spent;
    return spentToday();
  }

  /** Check the token: valid, made on the studio's page for this action, and likely human. */
  async function recaptcha(token: string, action: string): Promise<void> {
    let ok = false;
    try {
      const a = await gcp.assess(token, action);
      if (!a.valid) log({ event: 'recaptcha_invalid', reason: a.invalidReason.slice(0, 100) });
      ok = a.valid && a.action === action && hostnames.has(a.hostname) && a.score >= MIN_RECAPTCHA_SCORE;
    } catch (error) {
      log({ event: 'recaptcha_error', message: error instanceof Error ? error.message : String(error) });
    }
    if (!ok) throw new HttpError(403, 'forbidden', 'The reCAPTCHA check failed. Reload the page and try again.');
  }

  /**
   * Ask, check, and on a failed check ask once more with the reason. The
   * cost of every call lands in `cost`, whatever happens.
   */
  async function askChecked<T>(
    prompt: string,
    schema: Record<string, unknown>,
    check: (answer: Record<string, unknown>) => Checked<T>,
    cost: Cost,
  ): Promise<{ value: T; note: string }> {
    let user = prompt;
    let lastError = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      let answer: Answer;
      try {
        answer = await ask(user, schema);
      } catch (error) {
        // A timeout or a dropped connection may still have been billed.
        cost.keep = true;
        log({ event: 'anthropic_error', message: error instanceof Error ? error.message : String(error) });
        throw new HttpError(502, 'upstream', 'The AI service is not answering right now. Try again in a minute.');
      }
      cost.micro += costMicroUsd(answer.usage);
      if (!answer.json) {
        lastError = `There was no usable answer (${answer.problem ?? 'unknown'}).`;
      } else {
        const checked = check(answer.json);
        if (checked.ok) {
          const note = typeof answer.json.note === 'string' ? answer.json.note.slice(0, 300) : '';
          return { value: checked.value, note };
        }
        lastError = checked.error;
      }
      user = retryPrompt(prompt, answer.json, lastError);
    }
    log({ event: 'answer_rejected', reason: lastError.slice(0, 200) });
    throw new HttpError(502, 'upstream', "The AI couldn't come up with an answer that compiles. Try again, or edit it by hand.");
  }

  /**
   * Everything a POST does before Claude, cheapest first: the rate limit,
   * a read of today's spend, reCAPTCHA (billed per assessment), then the
   * reservation, which holds back the worst case a request can cost so a
   * burst across instances can't overshoot the budget.
   */
  async function gate(ip: string, token: string, action: string, cost: Cost): Promise<void> {
    if (!limiter.take(ip, now())) {
      throw new HttpError(429, 'rate_limited', 'Too many AI requests from here. Try again later.');
    }
    const spent = new HttpError(429, 'budget_spent', "Today's AI budget is spent. It resets at midnight UTC.");
    if ((await spentToday()) >= budgetMicro) throw spent;
    await recaptcha(token, action);
    const day = budgetDay(now());
    const total = await gcp.addSpend(day, RESERVE_MICRO_USD);
    if (total > budgetMicro) {
      try {
        remember(day, await gcp.addSpend(day, -RESERVE_MICRO_USD));
      } catch (error) {
        log({ event: 'budget_write_error', message: error instanceof Error ? error.message : String(error) });
      }
      throw spent;
    }
    remember(day, total);
    cost.reserved = RESERVE_MICRO_USD;
    cost.day = day;
  }

  /** Turn the reservation into what the request really cost; returns the budget left. */
  async function settle(cost: Cost): Promise<number> {
    if (cost.reserved <= 0) return 0;
    const delta = cost.keep ? 0 : Math.ceil(cost.micro) - cost.reserved;
    cost.reserved = 0;
    try {
      const total = delta === 0 ? await gcp.spentMicroUsd(cost.day) : await gcp.addSpend(cost.day, delta);
      remember(cost.day, total);
      return budgetLeft(total, config.dailyBudgetUsd);
    } catch (error) {
      log({ event: 'budget_write_error', message: error instanceof Error ? error.message : String(error) });
      return 0;
    }
  }

  function parseBody(req: AppRequest): unknown {
    if (req.body === undefined) throw new HttpError(413, 'bad_request', 'The request is too large.');
    const type = req.headers['content-type'] ?? '';
    if (!/^application\/json\b/i.test(type)) {
      throw new HttpError(415, 'bad_request', 'Send JSON (Content-Type: application/json).');
    }
    try {
      return JSON.parse(req.body);
    } catch {
      throw new HttpError(400, 'bad_request', 'The body is not valid JSON.');
    }
  }

  async function fix(req: AppRequest, cost: Cost): Promise<FixResponse> {
    const body = parseFix(parseBody(req));
    await gate(req.ip, body.recaptcha, 'fix', cost);
    const { value, note } = await askChecked(
      fixPrompt(body.score, body.errors),
      FIX_SCHEMA,
      (answer) => checkFix(body.score, answer.edits),
      cost,
    );
    return { edits: value, note, budgetLeft: await settle(cost) };
  }

  async function bar(req: AppRequest, cost: Cost): Promise<BarResponse> {
    const body = parseBar(parseBody(req));
    await gate(req.ip, body.recaptcha, 'bar', cost);
    const { value, note } = await askChecked(
      barPrompt(body.score, body.track, body.bar, body.measure, body.action),
      BAR_SCHEMA,
      (answer) => checkBar(body.score, body.track, body.bar, body.measure, answer.measure),
      cost,
    );
    return { measure: value, note, budgetLeft: await settle(cost) };
  }

  async function status(): Promise<StatusResponse> {
    let left = 0;
    try {
      left = budgetLeft(await spentTodayCached(), config.dailyBudgetUsd);
    } catch (error) {
      log({ event: 'budget_read_error', message: error instanceof Error ? error.message : String(error) });
    }
    return { enabled: !config.disabled && left > 0, budgetLeft: left };
  }

  return async (req) => {
    const started = now();
    const cost: Cost = { micro: 0, reserved: 0, day: '', keep: false };
    let res: AppResponse;
    const route = `${req.method} ${req.path}`;
    try {
      res = await handle(req, cost);
    } catch (error) {
      if (error instanceof HttpError || error instanceof BadRequest) {
        const status = error instanceof HttpError ? error.status : 400;
        const code = error instanceof HttpError ? error.code : 'bad_request';
        res = json(status, { error: code, message: error.message } satisfies ErrorResponse);
      } else {
        log({ event: 'internal_error', message: error instanceof Error ? error.message : String(error) });
        res = json(500, { error: 'upstream', message: 'Something went wrong in the AI proxy.' } satisfies ErrorResponse);
      }
      // A failed request after the reservation settles what it really spent.
      await settle(cost);
      const origin = req.headers.origin;
      if (origin && config.allowedOrigins.includes(origin)) {
        Object.assign(res.headers, corsHeaders(origin));
      }
    }
    if (req.path !== '/health') {
      log({
        route,
        status: res.status,
        ms: now() - started,
        costMicroUsd: Math.ceil(cost.micro),
        ip: ipHash(req.ip),
      });
    }
    return res;
  };

  async function handle(req: AppRequest, cost: Cost): Promise<AppResponse> {
    if (req.path === '/health' && req.method === 'GET') return json(200, { ok: true });

    const routes: Record<string, string[]> = { '/v1/status': ['GET'], '/v1/fix': ['POST'], '/v1/bar': ['POST'] };
    const methods = routes[req.path];
    if (!methods) return json(404, { error: 'bad_request', message: 'No such route.' } satisfies ErrorResponse);

    const origin = req.headers.origin;
    if (!origin || !config.allowedOrigins.includes(origin)) {
      return json(403, { error: 'forbidden', message: 'This origin may not use the AI proxy.' } satisfies ErrorResponse);
    }
    const cors = corsHeaders(origin);
    if (req.method === 'OPTIONS') return { status: 204, headers: cors, body: '' };
    if (!methods.includes(req.method)) {
      return json(405, { error: 'bad_request', message: `Use ${methods.join(' or ')}.` } satisfies ErrorResponse,
        { ...cors, Allow: [...methods, 'OPTIONS'].join(', ') });
    }

    if (req.path === '/v1/status') return json(200, await status(), cors);
    if (config.disabled) {
      throw new HttpError(503, 'disabled', 'The AI features are switched off for now.');
    }
    if (req.path === '/v1/fix') return json(200, await fix(req, cost), cors);
    return json(200, await bar(req, cost), cors);
  }
}

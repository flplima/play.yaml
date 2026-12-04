/**
 * test.ts — the AI proxy with Claude and Google Cloud faked: validation,
 * origins, reCAPTCHA, rate limits, the daily budget, answer checking and
 * the budget guard.
 */
import assert from 'assert';
import Anthropic from '@anthropic-ai/sdk';
import { STATUS_CACHE_MS, createApp } from './src/app';
import type { AppRequest, Deps } from './src/app';
import { HAIKU_RATES, MAX_INPUT_TOKENS, RESERVE_MICRO_USD, budgetDay, budgetLeft, costMicroUsd } from './src/budget';
import { applyLineEdits, checkBar, replaceBar } from './src/check';
import { MAX_TOKENS, MODEL, makeAsk } from './src/claude';
import type { Answer, Ask } from './src/claude';
import { readConfig } from './src/config';
import type { Config } from './src/config';
import { fakeGcp, metadataToken, realGcp } from './src/gcp';
import { handleAlert, readAlert } from './src/guard';
import { RateLimiter, clientIp } from './src/limits';
import { ANTHROPIC_AUDIENCE, googleIdentityToken, makeClient, readFederation } from './src/anthropic';

let passed = 0;
const failed: string[] = [];
async function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failed.push(name);
    console.error(`  ✗ ${name}`);
    console.error(String(error instanceof Error ? error.stack ?? error.message : error).replace(/^/gm, '      '));
  }
}

const ORIGIN = 'https://studio.example';
const HOST = 'studio.example';
const NOW = Date.UTC(2026, 11, 3, 12, 0, 0);
const DAY = '2026-12-03';

const BROKEN = `tempo: 90
tracks:
  piano:
    play:
      - "c d e f"
      - "g a b c^"
    oops: [`;
const GOOD = `tempo: 90
tracks:
  piano:
    play:
      - "c d e f"
      - "g a b c^"
  bass:
    measure: 3/4
    play:
      - "c _ _"
      - 2: "g _ _"`;

const USAGE = { input_tokens: 1000, output_tokens: 200, cache_creation_input_tokens: 0, cache_read_input_tokens: 12_000 };

function config(over: Partial<Config> = {}): Config {
  return {
    allowedOrigins: [ORIGIN],
    dailyBudgetUsd: 0.33,
    disabled: false,
    gcpProject: 'p',
    region: 'r',
    recaptchaKey: 'k',
    gcpFake: true,
    ...over,
  };
}

/** A fake Claude that answers from a list, and records the prompts. */
function scripted(answers: (Record<string, unknown> | undefined)[]): Ask & { prompts: string[] } {
  const prompts: string[] = [];
  const ask: Ask = async (user) => {
    prompts.push(user);
    const json = answers[prompts.length - 1];
    const answer: Answer = { json, usage: USAGE, problem: json ? undefined : 'not JSON' };
    return answer;
  };
  return Object.assign(ask, { prompts });
}

function setup(over: Partial<Deps> & { answers?: (Record<string, unknown> | undefined)[] } = {}) {
  const gcp = fakeGcp(HOST);
  const ask = scripted(over.answers ?? []);
  const logs: Record<string, unknown>[] = [];
  let clock = NOW;
  const app = createApp({
    config: config(),
    gcp,
    ask,
    now: () => clock,
    log: (line) => logs.push(line),
    ...over,
  });
  return { app, gcp, ask, logs, tick: (ms: number) => (clock += ms) };
}

function post(path: string, body: unknown, over: Partial<AppRequest> = {}): AppRequest {
  return {
    method: 'POST',
    path,
    headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify(body),
    ip: '203.0.113.7',
    ...over,
  };
}

const fixBody = (over: Record<string, unknown> = {}) => ({
  score: BROKEN,
  errors: [{ line: 7, message: 'unclosed [' }],
  recaptcha: 'tok',
  ...over,
});
const barBody = (over: Record<string, unknown> = {}) => ({
  score: GOOD, track: 'piano', bar: 2, measure: 'g a b c^', action: 'vary', recaptcha: 'tok', ...over,
});
const goodFix = { edits: [{ fromLine: 7, toLine: 7, text: '' }], note: 'Removed a stray line.' };

async function main() {
  console.log('budget');
  await check('federation ids: unset means none, a malformed value throws', () => {
    assert.strictEqual(readFederation(undefined), undefined);
    assert.strictEqual(readFederation('  '), undefined);
    assert.deepStrictEqual(readFederation('{"ruleId":"fdrl_1","organizationId":"org","serviceAccountId":""}'), {
      ruleId: 'fdrl_1', organizationId: 'org', serviceAccountId: undefined, workspaceId: undefined,
    });
    assert.throws(() => readFederation('{"ruleId":"x","organizationId":"org"}'), /fdrl_/);
    assert.throws(() => readFederation('{"ruleId":"fdrl_1"}'), /organizationId/);
  });

  await check('the identity token comes from the metadata server, for api.anthropic.com, with the email claim', async () => {
    let asked = '';
    let flavor = '';
    const fake = (async (url: string, init?: RequestInit) => {
      asked = url;
      flavor = new Headers(init?.headers).get('Metadata-Flavor') ?? '';
      return new Response('header.payload.sig\n');
    }) as typeof fetch;
    assert.strictEqual(await googleIdentityToken(fake)(), 'header.payload.sig');
    assert.ok(asked.includes(`audience=${encodeURIComponent(ANTHROPIC_AUDIENCE)}`) && asked.includes('format=full'), asked);
    assert.strictEqual(flavor, 'Google');
  });

  await check('with federation ids the client exchanges the Google token, without an API key', async () => {
    const calls: { url: string; body: string; auth: string }[] = [];
    const fake = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      const body = typeof init?.body === 'string' ? init.body : '';
      calls.push({ url, body, auth: new Headers(init?.headers).get('authorization') ?? '' });
      if (url.startsWith('http://metadata.google.internal/')) return new Response('google.jwt.token');
      if (url.endsWith('/v1/oauth/token')) {
        return Response.json({ access_token: 'claude-access', token_type: 'Bearer', expires_in: 600, scope: 'workspace:inference' });
      }
      return Response.json({ id: 'msg', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content: [{ type: 'text', text: '{}' }],
        stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } });
    }) as typeof fetch;
    const env = { ANTHROPIC_FEDERATION: '{"ruleId":"fdrl_1","organizationId":"org-1","serviceAccountId":"svac_1"}' };
    const client = makeClient(env as NodeJS.ProcessEnv, fake);
    await client.messages.create({ model: 'claude-haiku-5-5', max_tokens: 10, messages: [{ role: 'user', content: 'hi' }] });
    assert.ok(calls.every((c) => !c.url.startsWith('https://api.anthropic.com') || c.url.endsWith('/v1/oauth/token') || c.url.endsWith('/v1/messages')));
    const exchange = calls.find((c) => c.url.endsWith('/v1/oauth/token'));
    assert.ok(exchange, 'no token exchange');
    const sent = JSON.parse(exchange!.body);
    assert.strictEqual(sent.assertion, 'google.jwt.token');
    assert.strictEqual(sent.federation_rule_id, 'fdrl_1');
    assert.strictEqual(sent.organization_id, 'org-1');
    const message = calls.find((c) => c.url.endsWith('/v1/messages'));
    assert.strictEqual(message?.auth, 'Bearer claude-access');
  });

  await check('cost from a usage object counts cache writes at 1.25x and reads at 0.1x input', () => {
    assert.strictEqual(HAIKU_RATES.cacheWrite, 0.125);
    // 1000 in × 0.1 + 200 out × 0.5 + 12000 cache write × 0.125 = 100 + 100 + 1500
    assert.strictEqual(costMicroUsd({ input_tokens: 1000, output_tokens: 200, cache_creation_input_tokens: 12_000, cache_read_input_tokens: null }), 1700);
    // 1000 × 0.1 + 200 × 0.5 + 12000 cache read × 0.01 = 100 + 100 + 120
    assert.ok(Math.abs(costMicroUsd(USAGE) - 320) < 1e-9);
  });
  await check('budgetLeft clamps to 0..1 and a UTC day keys the document', () => {
    assert.strictEqual(budgetLeft(0, 0.33), 1);
    assert.strictEqual(budgetLeft(165_000, 0.33), 0.5);
    assert.strictEqual(budgetLeft(400_000, 0.33), 0);
    assert.strictEqual(budgetLeft(0, 0), 0);
    assert.strictEqual(budgetDay(Date.UTC(2026, 0, 1, 23, 59)), '2026-01-01');
  });
  await check('config: defaults and the comma list of origins', () => {
    const c = readConfig({ ALLOWED_ORIGINS: 'https://a.example, https://b.example/' });
    assert.deepStrictEqual(c.allowedOrigins, ['https://a.example', 'https://b.example']);
    assert.strictEqual(c.dailyBudgetUsd, 0.33);
    assert.strictEqual(c.disabled, false);
    assert.strictEqual(readConfig({ AI_DISABLED: '1', DAILY_BUDGET_USD: '1.5' }).dailyBudgetUsd, 1.5);
  });

  console.log('routes, origins and validation');
  await check('health answers without an origin', async () => {
    const { app } = setup();
    const res = await app({ method: 'GET', path: '/health', headers: {}, body: '', ip: '1' });
    assert.strictEqual(res.status, 200);
  });
  await check('an unknown origin gets 403 and no CORS headers', async () => {
    const { app, ask } = setup({ answers: [goodFix] });
    for (const origin of ['https://evil.example', undefined]) {
      const res = await app(post('/v1/fix', fixBody(), { headers: { origin, 'content-type': 'application/json' } }));
      assert.strictEqual(res.status, 403);
      assert.strictEqual(JSON.parse(res.body).error, 'forbidden');
      assert.ok(!('Access-Control-Allow-Origin' in res.headers));
    }
    assert.strictEqual(ask.prompts.length, 0);
  });
  await check('preflight from the studio gets the CORS headers', async () => {
    const { app } = setup();
    const res = await app({ method: 'OPTIONS', path: '/v1/bar', headers: { origin: ORIGIN }, body: '', ip: '1' });
    assert.strictEqual(res.status, 204);
    assert.strictEqual(res.headers['Access-Control-Allow-Origin'], ORIGIN);
    assert.match(res.headers['Access-Control-Allow-Methods'], /POST/);
    assert.strictEqual(res.headers['Access-Control-Allow-Headers'], 'Content-Type');
  });
  await check('status reports enabled and the budget left', async () => {
    const { app, gcp } = setup();
    gcp.spend.set(DAY, 33_000);
    const res = await app({ method: 'GET', path: '/v1/status', headers: { origin: ORIGIN }, body: '', ip: '1' });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(JSON.parse(res.body), { enabled: true, budgetLeft: 0.9 });
    assert.strictEqual(res.headers['Access-Control-Allow-Origin'], ORIGIN);
  });
  await check('bad bodies: 400 bad_request, too large 413, not JSON 415; Claude never called', async () => {
    const { app, ask } = setup();
    const cases: [AppRequest, number][] = [
      [post('/v1/fix', fixBody({ score: 'x'.repeat(20_001) })), 400],
      [post('/v1/fix', fixBody({ errors: Array(6).fill({ line: 1, message: 'm' }) })), 400],
      [post('/v1/fix', fixBody({ errors: [{ line: 99, message: 'm' }] })), 400],
      [post('/v1/fix', fixBody({ recaptcha: '' })), 400],
      [post('/v1/bar', barBody({ action: 'shred' })), 400],
      [post('/v1/bar', barBody({ measure: 'c '.repeat(151) })), 400],
      [post('/v1/bar', barBody({ bar: 0 })), 400],
      [post('/v1/bar', barBody({ measure: 'c\nd' })), 400],
      [post('/v1/bar', [1, 2]), 400],
      [{ ...post('/v1/bar', barBody()), body: '{nope' }, 400],
      [{ ...post('/v1/bar', barBody()), body: undefined }, 413],
      [post('/v1/bar', barBody(), { headers: { origin: ORIGIN, 'content-type': 'text/plain' } }), 415],
    ];
    for (const [req, status] of cases) {
      const res = await app(req);
      assert.strictEqual(res.status, status, `${req.body?.slice(0, 60)} → ${res.status}`);
      assert.strictEqual(JSON.parse(res.body).error, 'bad_request');
      assert.strictEqual(res.headers['Access-Control-Allow-Origin'], ORIGIN);
    }
    assert.strictEqual(ask.prompts.length, 0);
  });
  await check('wrong method 405, unknown route 404', async () => {
    const { app } = setup();
    assert.strictEqual((await app({ ...post('/v1/fix', {}), method: 'GET' })).status, 405);
    assert.strictEqual((await app(post('/v1/other', {}))).status, 404);
  });
  await check('AI_DISABLED: POSTs 503 disabled, status enabled false', async () => {
    const { app, ask } = setup({ config: config({ disabled: true }) });
    const res = await app(post('/v1/fix', fixBody()));
    assert.strictEqual(res.status, 503);
    assert.strictEqual(JSON.parse(res.body).error, 'disabled');
    const status = await app({ method: 'GET', path: '/v1/status', headers: { origin: ORIGIN }, body: '', ip: '1' });
    assert.strictEqual(JSON.parse(status.body).enabled, false);
    assert.strictEqual(ask.prompts.length, 0);
  });

  console.log('reCAPTCHA');
  for (const [name, assessment] of [
    ['an invalid token', { valid: false, action: 'fix', score: 0.9, hostname: HOST, invalidReason: 'EXPIRED' }],
    ['a token for another action', { valid: true, action: 'bar', score: 0.9, hostname: HOST, invalidReason: '' }],
    ['a score under 0.5', { valid: true, action: 'fix', score: 0.3, hostname: HOST, invalidReason: '' }],
    ['a token made on another site', { valid: true, action: 'fix', score: 0.9, hostname: 'evil.example', invalidReason: '' }],
    ['a token with no hostname', { valid: true, action: 'fix', score: 0.9, hostname: '', invalidReason: '' }],
  ] as const) {
    await check(`${name} is refused with 403 forbidden, nothing reserved`, async () => {
      const gcp = fakeGcp(HOST);
      gcp.assess = async () => assessment;
      const { app, ask, logs } = setup({ gcp, answers: [goodFix] });
      const res = await app(post('/v1/fix', fixBody()));
      assert.strictEqual(res.status, 403);
      assert.strictEqual(JSON.parse(res.body).error, 'forbidden');
      assert.strictEqual(ask.prompts.length, 0);
      assert.strictEqual(gcp.spend.get(DAY) ?? 0, 0);
      if (!assessment.valid) assert.ok(logs.some((l) => l.event === 'recaptcha_invalid' && l.reason === 'EXPIRED'));
    });
  }
  await check('the assessment asks for the route\'s action', async () => {
    const gcp = fakeGcp();
    const seen: string[] = [];
    gcp.assess = async (token, action) => {
      seen.push(`${token}:${action}`);
      return { valid: true, action, score: 0.7, hostname: HOST, invalidReason: '' };
    };
    const { app } = setup({ gcp, answers: [{ measure: 'g g a a', note: 'n' }, goodFix] });
    await app(post('/v1/bar', barBody()));
    await app(post('/v1/fix', fixBody()));
    assert.deepStrictEqual(seen, ['tok:bar', 'tok:fix']);
  });

  console.log('rate limits');
  await check('10 an hour per IP, then 429 rate_limited; another IP is unaffected', async () => {
    const { app, ask } = setup({ answers: Array(20).fill({ measure: 'g g a a', note: 'n' }) });
    for (let i = 0; i < 10; i++) assert.strictEqual((await app(post('/v1/bar', barBody()))).status, 200);
    const res = await app(post('/v1/bar', barBody()));
    assert.strictEqual(res.status, 429);
    assert.strictEqual(JSON.parse(res.body).error, 'rate_limited');
    assert.strictEqual(ask.prompts.length, 10);
    assert.strictEqual((await app(post('/v1/bar', barBody(), { ip: '198.51.100.1' }))).status, 200);
  });
  await check('30 a day per IP, across hours', () => {
    const limiter = new RateLimiter();
    let t = NOW;
    let allowed = 0;
    for (let hour = 0; hour < 5; hour++, t += 3_600_001) {
      for (let i = 0; i < 10; i++) if (limiter.take('ip', t + i)) allowed++;
    }
    assert.strictEqual(allowed, 30);
    assert.ok(limiter.take('ip', NOW + 86_400_000 + 10), 'the oldest hit fell out of the day');
  });
  await check('the IP is the last X-Forwarded-For entry, the one Cloud Run appends', () => {
    assert.strictEqual(clientIp('203.0.113.9', '10.0.0.2'), '203.0.113.9');
    // Whatever the client puts in front, the address Cloud Run saw is last.
    assert.strictEqual(clientIp('1.2.3.4, 203.0.113.9', '10.0.0.2'), '203.0.113.9');
    assert.strictEqual(clientIp('5.6.7.8,  203.0.113.9 ', '10.0.0.2'), '203.0.113.9');
    assert.strictEqual(clientIp(undefined, '10.0.0.2'), '10.0.0.2');
    assert.strictEqual(clientIp('', '10.0.0.2'), '10.0.0.2');
    assert.strictEqual(clientIp('1.2.3.4, ', '10.0.0.2'), '10.0.0.2');
  });

  console.log('daily budget');
  await check('the reservation is the worst case of two calls at the dearest input rate', () => {
    assert.strictEqual(RESERVE_MICRO_USD, 2 * (MAX_INPUT_TOKENS * 0.125 + MAX_TOKENS * 0.5));
    assert.ok(RESERVE_MICRO_USD < 330_000 / 10, 'a $0.33 day still fits a fair number of requests');
  });
  await check('spent ≥ budget: 429 budget_spent before reCAPTCHA or any Claude call', async () => {
    const { app, gcp, ask } = setup({ answers: [goodFix] });
    let assessed = 0;
    const assess = gcp.assess;
    gcp.assess = async (t, a) => { assessed++; return assess(t, a); };
    gcp.spend.set(DAY, 330_000);
    const res = await app(post('/v1/fix', fixBody()));
    assert.strictEqual(res.status, 429);
    assert.strictEqual(JSON.parse(res.body).error, 'budget_spent');
    assert.strictEqual(ask.prompts.length, 0);
    assert.strictEqual(assessed, 0, 'no paid assessment once the budget is spent');
    assert.strictEqual(gcp.spend.get(DAY), 330_000);
  });
  await check('the gate runs rate limit, budget read, reCAPTCHA, reservation, in that order', async () => {
    const { app, gcp } = setup({ answers: [goodFix] });
    const order: string[] = [];
    const { spentMicroUsd, assess, addSpend } = gcp;
    gcp.spentMicroUsd = async (d) => { order.push('read'); return spentMicroUsd(d); };
    gcp.assess = async (t, a) => { order.push('recaptcha'); return assess(t, a); };
    gcp.addSpend = async (d, m) => { order.push(m === RESERVE_MICRO_USD ? 'reserve' : 'settle'); return addSpend(d, m); };
    assert.strictEqual((await app(post('/v1/fix', fixBody()))).status, 200);
    assert.deepStrictEqual(order, ['read', 'recaptcha', 'reserve', 'settle']);
  });
  await check('a reservation that would pass the budget is given back: 429, no Claude call', async () => {
    const { app, gcp, ask } = setup({ answers: [goodFix] });
    gcp.spend.set(DAY, 330_000 - RESERVE_MICRO_USD + 1);
    const res = await app(post('/v1/fix', fixBody()));
    assert.strictEqual(res.status, 429);
    assert.strictEqual(JSON.parse(res.body).error, 'budget_spent');
    assert.strictEqual(ask.prompts.length, 0);
    assert.strictEqual(gcp.spend.get(DAY), 330_000 - RESERVE_MICRO_USD + 1);
  });
  await check('a burst of requests never lets more calls through than the budget holds', async () => {
    // Many requests at once, from many IPs; Claude answers slowly.
    const gcp = fakeGcp(HOST);
    let calls = 0;
    let peak = 0;
    const ask: Ask = async () => {
      calls++;
      peak = Math.max(peak, gcp.spend.get(DAY) ?? 0);
      await new Promise((r) => setTimeout(r, 5));
      return { json: goodFix, usage: USAGE };
    };
    const { app } = setup({ gcp, ask });
    const results = await Promise.all(Array.from({ length: 60 }, (_, i) =>
      app(post('/v1/fix', fixBody(), { ip: `198.51.100.${i}` }))));
    const ok = results.filter((r) => r.status === 200).length;
    assert.strictEqual(ok, Math.floor(330_000 / RESERVE_MICRO_USD));
    assert.strictEqual(calls, ok);
    assert.ok(peak <= 330_000, `the counter peaked at ${peak}`);
    assert.ok(results.every((r) => r.status === 200 || JSON.parse(r.body).error === 'budget_spent'));
    assert.strictEqual(gcp.spend.get(DAY), Math.ceil(costMicroUsd(USAGE)) * ok);
  });
  await check('Claude timing out keeps the whole reservation spent', async () => {
    const { app, gcp } = setup({ ask: async () => { throw new Error('timeout'); } });
    gcp.spend.set(DAY, 1000);
    const res = await app(post('/v1/bar', barBody()));
    assert.strictEqual(res.status, 502);
    assert.strictEqual(gcp.spend.get(DAY), 1000 + RESERVE_MICRO_USD);
  });
  await check('an answer adds its cost to today and reports budgetLeft', async () => {
    const { app, gcp } = setup({ answers: [goodFix] });
    gcp.spend.set(DAY, 100_000);
    const res = await app(post('/v1/fix', fixBody()));
    assert.strictEqual(res.status, 200);
    assert.strictEqual(gcp.spend.get(DAY), 100_320);
    assert.strictEqual(JSON.parse(res.body).budgetLeft, 1 - 100_320 / 330_000);
  });
  await check('a failed answer still pays for both calls', async () => {
    const bad = { edits: [{ fromLine: 1, toLine: 1, text: 'tempo: [' }], note: 'x' };
    const { app, gcp } = setup({ answers: [bad, bad] });
    const res = await app(post('/v1/fix', fixBody()));
    assert.strictEqual(res.status, 502);
    assert.strictEqual(gcp.spend.get(DAY), 640);
  });
  await check('status reads Firestore at most once every 10 s', async () => {
    const { app, gcp, tick } = setup();
    let reads = 0;
    const read = gcp.spentMicroUsd;
    gcp.spentMicroUsd = async (d) => { reads++; return read(d); };
    const status = async () => JSON.parse((await app({ method: 'GET', path: '/v1/status', headers: { origin: ORIGIN }, body: '', ip: '1' })).body);
    gcp.spend.set(DAY, 33_000);
    assert.strictEqual((await status()).budgetLeft, 0.9);
    gcp.spend.set(DAY, 165_000);
    tick(STATUS_CACHE_MS - 1);
    assert.strictEqual((await status()).budgetLeft, 0.9);
    assert.strictEqual(reads, 1);
    tick(1);
    assert.strictEqual((await status()).budgetLeft, 0.5);
    assert.strictEqual(reads, 2);
  });

  console.log('answers');
  await check('a fix is applied, compiled, and sent back with the note', async () => {
    const { app, ask, logs } = setup({ answers: [goodFix] });
    const res = await app(post('/v1/fix', fixBody()));
    assert.strictEqual(res.status, 200, res.body);
    const body = JSON.parse(res.body);
    assert.deepStrictEqual(body.edits, goodFix.edits);
    assert.strictEqual(body.note, goodFix.note);
    assert.match(ask.prompts[0], /7\| {5}oops: \[/);
    assert.match(ask.prompts[0], /line 7: unclosed \[/);
    const line = logs.find((l) => l.route === 'POST /v1/fix')!;
    assert.deepStrictEqual(Object.keys(line).sort(), ['costMicroUsd', 'ip', 'ms', 'route', 'status']);
    assert.notStrictEqual(line.ip, '203.0.113.7');
    assert.ok(!JSON.stringify(logs).includes('oops'), 'no score text in the logs');
  });
  await check('a fix that does not compile is retried once with the error', async () => {
    const bad = { edits: [{ fromLine: 7, toLine: 7, text: '    oops: [' }], note: 'x' };
    const { app, ask } = setup({ answers: [bad, goodFix] });
    const res = await app(post('/v1/fix', fixBody()));
    assert.strictEqual(res.status, 200, res.body);
    assert.strictEqual(ask.prompts.length, 2);
    assert.match(ask.prompts[1], /still doesn't compile/);
    assert.match(ask.prompts[1], /oops: \[/);
  });
  await check('two failures answer 502 upstream with a plain message', async () => {
    const { app, ask } = setup({ answers: [undefined, { edits: [], note: '' }] });
    const res = await app(post('/v1/fix', fixBody()));
    assert.strictEqual(res.status, 502);
    const body = JSON.parse(res.body);
    assert.strictEqual(body.error, 'upstream');
    assert.ok(body.message.length > 10);
    assert.strictEqual(ask.prompts.length, 2);
  });
  await check('Claude erroring answers 502 upstream', async () => {
    const { app } = setup({ ask: async () => { throw new Error('overloaded'); } });
    const res = await app(post('/v1/bar', barBody()));
    assert.strictEqual(res.status, 502);
  });
  await check('edits are checked: range, overlap, count, size', () => {
    const score = 'a\nb\nc';
    assert.ok(!applyLineEdits(score, [{ fromLine: 0, toLine: 1, text: '' }]).ok);
    assert.ok(!applyLineEdits(score, [{ fromLine: 2, toLine: 4, text: '' }]).ok);
    assert.ok(!applyLineEdits(score, [{ fromLine: 1, toLine: 2, text: '' }, { fromLine: 2, toLine: 3, text: '' }]).ok);
    assert.ok(!applyLineEdits(score, Array(6).fill({ fromLine: 1, toLine: 1, text: '' })).ok);
    assert.ok(!applyLineEdits(score, [{ fromLine: 1, toLine: 1, text: 'x\n'.repeat(41) + 'x' }]).ok);
    const r = applyLineEdits(score, [{ fromLine: 3, toLine: 3, text: 'C1\nC2' }, { fromLine: 1, toLine: 1, text: 'A' }]);
    assert.ok(r.ok && r.value.score === 'A\nb\nC1\nC2');
  });
  await check('a bar answer is cleaned of quotes and checked', async () => {
    const { app } = setup({ answers: [{ measure: '"g a b a"', note: 'Turned the top back down.' }] });
    const res = await app(post('/v1/bar', barBody()));
    assert.strictEqual(res.status, 200, res.body);
    assert.strictEqual(JSON.parse(res.body).measure, 'g a b a');
  });
  await check('a bar with a different number of beats is retried', async () => {
    const { app, ask } = setup({ answers: [{ measure: 'c d ||2/4|| e f', note: 'x' }, { measure: 'g a', note: 'ok' }] });
    const res = await app(post('/v1/bar', barBody({ track: 'bass', bar: 2, measure: 'g _ _' })));
    assert.strictEqual(res.status, 200, res.body);
    assert.strictEqual(JSON.parse(res.body).measure, 'g a');
    assert.match(ask.prompts[1], /meter/);
  });
  await check('bar beats: the track\'s meter, meter changes, unknown tokens', () => {
    assert.ok(checkBar(GOOD, 'bass', 2, 'g _ _', 'g a b').ok);
    const meter = checkBar(GOOD, 'piano', 1, 'c d e f', '3/4 c d e');
    assert.ok(!meter.ok);
    const unknown = checkBar(GOOD, 'piano', 1, 'c d e f', 'c zz e f');
    assert.ok(!unknown.ok && /zz/.test(unknown.error));
    assert.ok(!checkBar(GOOD, 'piano', 1, 'c d e f', 'c d e f').ok, 'unchanged');
    assert.ok(!checkBar(GOOD, 'piano', 1, 'c d e f', '').ok);
  });
  await check('replaceBar finds the bar as written, block or list, numbered or not', () => {
    const block = 'play: |\n  c d e f\n  g a\n  c d e f\n';
    assert.strictEqual(replaceBar(block, '', 3, 'c d e f', 'e e'), 'play: |\n  c d e f\n  g a\n  e e\n');
    assert.strictEqual(replaceBar(GOOD, 'bass', 2, 'g _ _', 'g a b'), GOOD.replace('2: "g _ _"', '2: "g a b"'));
    assert.strictEqual(replaceBar(GOOD, 'bass', 1, 'g _ _', 'x'), undefined);
    assert.strictEqual(replaceBar(GOOD, 'nobody', 1, 'c d e f', 'x'), undefined);
  });

  console.log('the Anthropic request');
  await check('model, tokens, effort, schema and the cached reference are fixed server-side', async () => {
    const bodies: any[] = [];
    const client = new Anthropic({
      apiKey: 'test-key',
      maxRetries: 0,
      fetch: (async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({
          id: 'msg_1', type: 'message', role: 'assistant', model: MODEL,
          content: [{ type: 'text', text: JSON.stringify({ measure: 'g g a a', note: 'n' }) }],
          stop_reason: 'end_turn', stop_sequence: null,
          usage: { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 7 },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }) as typeof fetch,
    });
    const ask = makeAsk(client, 'THE REFERENCE');
    const { app } = setup({ ask });
    const res = await app(post('/v1/bar', { ...barBody(), model: 'claude-opus-5-5', max_tokens: 99999, system: 'pwned' }));
    assert.strictEqual(res.status, 200, res.body);
    const b = bodies[0];
    assert.strictEqual(b.model, 'claude-haiku-5-5');
    assert.strictEqual(b.max_tokens, MAX_TOKENS);
    assert.strictEqual(b.output_config.effort, 'low');
    assert.strictEqual(b.output_config.format.type, 'json_schema');
    assert.deepStrictEqual(b.output_config.format.schema.required, ['measure', 'note']);
    assert.strictEqual(b.system[1].text, 'THE REFERENCE');
    assert.deepStrictEqual(b.system[1].cache_control, { type: 'ephemeral' });
    assert.ok(!JSON.stringify(b).includes('pwned'));
    assert.deepStrictEqual(Object.keys(b).sort(), ['max_tokens', 'messages', 'model', 'output_config', 'system']);
  });
  await check('a refusal or a cut-off answer counts as no answer', async () => {
    for (const stop of ['refusal', 'max_tokens']) {
      const client = new Anthropic({
        apiKey: 'k', maxRetries: 0,
        fetch: (async () => new Response(JSON.stringify({
          id: 'm', type: 'message', role: 'assistant', model: MODEL, content: [{ type: 'text', text: '{"measure":' }],
          stop_reason: stop, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 },
        }), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch,
      });
      const answer = await makeAsk(client, 'R')('u', {});
      assert.strictEqual(answer.json, undefined);
      assert.strictEqual(answer.usage.output_tokens, 1);
    }
  });

  console.log('Google Cloud over REST');
  await check('the metadata token is cached until it nears expiry', async () => {
    let calls = 0;
    let t = 0;
    const token = metadataToken((async (_url: string, init: RequestInit) => {
      calls++;
      assert.strictEqual((init.headers as Record<string, string>)['Metadata-Flavor'], 'Google');
      return new Response(JSON.stringify({ access_token: `t${calls}`, expires_in: 3600 }));
    }) as typeof fetch, () => t);
    assert.strictEqual(await token(), 't1');
    t = 3_000_000;
    assert.strictEqual(await token(), 't1');
    t = 3_600_000;
    assert.strictEqual(await token(), 't2');
  });
  await check('budget read, atomic increment and assessment requests', async () => {
    const seen: { url: string; method: string; body?: any }[] = [];
    const gcp = realGcp({
      project: 'proj', region: 'reg', recaptchaKey: 'site',
      token: async () => 'tok',
      fetch: (async (url: string, init: RequestInit) => {
        seen.push({ url, method: init.method ?? 'GET', body: init.body ? JSON.parse(String(init.body)) : undefined });
        assert.strictEqual((init.headers as Record<string, string>).Authorization, 'Bearer tok');
        if (url.endsWith('/budget/2026-12-02')) return new Response('{}', { status: 404 });
        if (url.endsWith('/budget/2026-12-03')) {
          return new Response(JSON.stringify({ fields: { spentMicroUsd: { integerValue: '1234' } } }));
        }
        if (url.includes('assessments')) {
          const valid = JSON.parse(String(init.body)).event.token === 't';
          return new Response(JSON.stringify(valid
            ? { tokenProperties: { valid: true, action: 'bar', hostname: 'studio.example' }, riskAnalysis: { score: 0.8 } }
            : { tokenProperties: { valid: false, invalidReason: 'MALFORMED' } }));
        }
        if (url.endsWith(':commit')) {
          return new Response(JSON.stringify({ writeResults: [{ transformResults: [{ integerValue: '1554' }] }] }));
        }
        return new Response('{}');
      }) as typeof fetch,
    });
    assert.strictEqual(await gcp.spentMicroUsd('2026-12-02'), 0);
    assert.strictEqual(await gcp.spentMicroUsd('2026-12-03'), 1234);
    assert.strictEqual(await gcp.addSpend('2026-12-03', 320.4), 1554);
    const commit = seen[2];
    assert.strictEqual(commit.url, 'https://firestore.googleapis.com/v1/projects/proj/databases/(default)/documents:commit');
    assert.deepStrictEqual(commit.body.writes[0].updateTransforms, [{ fieldPath: 'spentMicroUsd', increment: { integerValue: '320' } }]);
    assert.strictEqual(commit.body.writes[0].update.name, 'projects/proj/databases/(default)/documents/budget/2026-12-03');
    assert.deepStrictEqual(await gcp.assess('t', 'bar'),
      { valid: true, action: 'bar', score: 0.8, hostname: 'studio.example', invalidReason: '' });
    assert.strictEqual(seen[3].url, 'https://recaptchaenterprise.googleapis.com/v1/projects/proj/assessments');
    assert.deepStrictEqual(seen[3].body, { event: { token: 't', siteKey: 'site', expectedAction: 'bar' } });
    assert.deepStrictEqual(await gcp.assess('junk', 'bar'),
      { valid: false, action: '', score: 0, hostname: '', invalidReason: 'MALFORMED' });
  });
  await check('a commit answer without the new total is an error', async () => {
    const gcp = realGcp({
      project: 'proj', region: 'reg', recaptchaKey: 'site', token: async () => 'tok',
      fetch: (async () => new Response('{"writeResults":[{}]}')) as typeof fetch,
    });
    await assert.rejects(gcp.addSpend('2026-12-03', 1), /no new total/);
  });

  console.log('budget guard');
  const alert = (costAmount: number, budgetAmount = 10) =>
    JSON.stringify({ message: { data: Buffer.from(JSON.stringify({ costAmount, budgetAmount })).toString('base64') } });
  const openPolicy = () => ({
    etag: 'e1',
    bindings: [
      { role: 'roles/run.invoker', members: ['allUsers', 'serviceAccount:ci@p.iam.gserviceaccount.com'] },
      { role: 'roles/run.viewer', members: ['allUsers'] },
    ],
  });
  await check('under 100% leaves the service open', async () => {
    const gcp = fakeGcp();
    gcp.policies.set('ai-proxy', openPolicy());
    for (const cost of [0, 5, 9.99]) {
      const r = await handleAlert(alert(cost), gcp, () => {});
      assert.deepStrictEqual(r, { status: 204, action: 'under_budget' });
    }
    assert.deepStrictEqual(gcp.policies.get('ai-proxy'), openPolicy());
  });
  await check('at 100% allUsers leaves run.invoker only, and again is a no-op', async () => {
    const gcp = fakeGcp();
    gcp.policies.set('ai-proxy', openPolicy());
    const logs: Record<string, unknown>[] = [];
    assert.deepStrictEqual(await handleAlert(alert(10), gcp, (l) => logs.push(l)), { status: 204, action: 'closed' });
    const after = gcp.policies.get('ai-proxy')!;
    assert.deepStrictEqual(after.bindings, [
      { role: 'roles/run.invoker', members: ['serviceAccount:ci@p.iam.gserviceaccount.com'] },
      { role: 'roles/run.viewer', members: ['allUsers'] },
    ]);
    assert.strictEqual(after.etag, 'e1');
    assert.strictEqual(logs[0].action, 'closed');
    assert.deepStrictEqual(await handleAlert(alert(12), gcp, () => {}), { status: 204, action: 'already_closed' });
  });
  await check('a binding left empty is dropped', async () => {
    const gcp = fakeGcp();
    gcp.policies.set('ai-proxy', { bindings: [{ role: 'roles/run.invoker', members: ['allUsers'] }] });
    await handleAlert(alert(11), gcp, () => {});
    assert.deepStrictEqual(gcp.policies.get('ai-proxy')!.bindings, []);
  });
  await check('not an alert: 204, nothing touched; a Cloud failure: 500 so Pub/Sub retries', async () => {
    const gcp = fakeGcp();
    assert.strictEqual((await handleAlert('{"message":{}}', gcp, () => {})).action, 'ignored');
    assert.strictEqual(readAlert('nope'), undefined);
    gcp.getServicePolicy = async () => { throw new Error('403'); };
    assert.deepStrictEqual(await handleAlert(alert(10), gcp, () => {}), { status: 500, action: 'error' });
  });

  console.log(`\n${passed} passed, ${failed.length} failed`);
  if (failed.length) process.exit(1);
}

main();

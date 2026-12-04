/**
 * server.ts: the entry point. Listens on $PORT (default 8080) and runs the
 * proxy, or the budget guard when ROLE=guard.
 */
import http from 'node:http';
import { makeClient } from './anthropic';
import { createApp } from './app';
import type { AppRequest } from './app';
import { makeAsk } from './claude';
import { readConfig } from './config';
import { fakeGcp, realGcp } from './gcp';
import { handleAlert } from './guard';
import { MAX_BODY_BYTES, clientIp } from './limits';
import { loadReference } from './reference';

/** The body as text, or undefined once it passes `limit` bytes (the rest is drained). */
function readBody(req: http.IncomingMessage, limit: number): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) over = true;
      else chunks.push(chunk);
    });
    req.on('end', () => resolve(over ? undefined : Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function main(): void {
  const config = readConfig();
  const gcp = config.gcpFake
    ? fakeGcp(config.allowedOrigins[0] ? new URL(config.allowedOrigins[0]).hostname : undefined)
    : realGcp({ project: config.gcpProject, region: config.region, recaptchaKey: config.recaptchaKey });
  const port = Number(process.env.PORT ?? 8080);

  let handler: (req: http.IncomingMessage, res: http.ServerResponse) => Promise<void>;

  if (process.env.ROLE === 'guard') {
    handler = async (req, res) => {
      const body = (await readBody(req, MAX_BODY_BYTES)) ?? '';
      if (req.method === 'GET' && req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"ok":true}');
        return;
      }
      if (req.method !== 'POST') {
        res.writeHead(405).end();
        return;
      }
      const result = await handleAlert(body, gcp);
      res.writeHead(result.status).end();
    };
  } else {
    // Workload identity federation on Cloud Run; ANTHROPIC_API_KEY for a local stub.
    const client = makeClient();
    const app = createApp({ config, gcp, ask: makeAsk(client, loadReference()) });
    handler = async (req, res) => {
      const request: AppRequest = {
        method: req.method ?? 'GET',
        path: (req.url ?? '/').split('?')[0],
        headers: Object.fromEntries(
          Object.entries(req.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : v]),
        ),
        body: await readBody(req, MAX_BODY_BYTES),
        ip: clientIp(
          typeof req.headers['x-forwarded-for'] === 'string' ? req.headers['x-forwarded-for'] : undefined,
          req.socket.remoteAddress,
        ),
      };
      const response = await app(request);
      res.writeHead(response.status, response.headers).end(response.body);
    };
  }

  const server = http.createServer((req, res) => {
    handler(req, res).catch((error) => {
      console.log(JSON.stringify({ event: 'server_error', message: error instanceof Error ? error.message : String(error) }));
      if (!res.headersSent) res.writeHead(500).end();
    });
  });
  server.listen(port, () => {
    console.log(JSON.stringify({ event: 'listening', role: process.env.ROLE === 'guard' ? 'guard' : 'proxy', port }));
  });
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

main();

// A stand-in for the Anthropic Messages API, for running the proxy locally
// without a key or any spending:
//
//   node scripts/stub-anthropic.mjs 8790 &
//   GCP_FAKE=1 ANTHROPIC_API_KEY=stub ANTHROPIC_BASE_URL=http://127.0.0.1:8790 \
//     ALLOWED_ORIGINS=http://localhost:5173 PORT=8080 node dist/server.mjs
//
// A bar request gets "g g a a" back; a fix request gets an edit that empties
// the score's last line.
import http from 'node:http';

const port = Number(process.argv[2] ?? 8790);

http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    if (req.method !== 'POST' || !req.url?.startsWith('/v1/messages')) {
      res.writeHead(404).end();
      return;
    }
    const request = JSON.parse(body);
    const isBar = 'measure' in (request.output_config?.format?.schema?.properties ?? {});
    const user = String(request.messages?.[0]?.content ?? '');
    const lines = (user.match(/^\d+\| /gm) ?? []).length;
    const answer = isBar
      ? { measure: 'g g a a', note: 'Stub: a plainer bar.' }
      : { edits: [{ fromLine: lines, toLine: lines, text: '' }], note: 'Stub: emptied the last line.' };
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
      id: 'msg_stub', type: 'message', role: 'assistant', model: request.model,
      content: [{ type: 'text', text: JSON.stringify(answer) }],
      stop_reason: 'end_turn', stop_sequence: null,
      usage: { input_tokens: 900, output_tokens: 120, cache_creation_input_tokens: 0, cache_read_input_tokens: 12000 },
    }));
  });
}).listen(port, '127.0.0.1', () => console.log(`stub Anthropic on http://127.0.0.1:${port}`));

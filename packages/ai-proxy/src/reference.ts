/**
 * reference.ts: docs/reference.md, the score format, which is the model's
 * system prompt. The build copies it next to server.mjs; from source (tests,
 * tsx) it is read from docs/.
 */
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export function loadReference(): string {
  const candidates = [
    new URL('./reference.md', import.meta.url),
    new URL('../../../docs/reference.md', import.meta.url),
  ];
  for (const url of candidates) {
    const file = fileURLToPath(url);
    if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
  }
  throw new Error('reference.md not found next to the server or in docs/');
}

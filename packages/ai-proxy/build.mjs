// Bundles the proxy into one file, dist/server.mjs (the SDK and core included),
// and copies the score reference next to it.
import { build } from 'esbuild';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

fs.rmSync(here('./dist'), { recursive: true, force: true });
await build({
  entryPoints: [here('./src/server.ts')],
  outfile: here('./dist/server.mjs'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  // core from source, so the bundle doesn't depend on core's own build.
  alias: { '@play.yaml/core': here('../core/src/index.ts') },
  legalComments: 'eof',
  logLevel: 'warning',
  // core's package.json lists "types" after "import"; harmless, and core is aliased to source anyway.
  logOverride: { 'package.json': 'silent' },
});
fs.copyFileSync(here('../../docs/reference.md'), here('./dist/reference.md'));
console.log('built dist/server.mjs and dist/reference.md');

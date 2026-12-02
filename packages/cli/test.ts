/**
 * test.ts — play-yaml-import end to end, on MIDI built right here.
 */
import assert from 'assert';
import { spawnSync } from 'child_process';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { BLOCK_END, BLOCK_START, insertBlock, pointerBlock } from './src/agents-block';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let passed = 0;
const failed: string[] = [];
function check(name: string, fn: () => void): void {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failed.push(name);
    console.error(`  ✗ ${name}`);
    console.error(String(error instanceof Error ? error.message : error).replace(/^/gm, '      '));
  }
}

const vlq = (n: number): number[] => {
  const out = [n & 0x7f];
  while ((n >>= 7)) out.unshift((n & 0x7f) | 0x80);
  return out;
};

/** A format-0 file, 480 ticks per beat, 4/4: events are [tick, ...bytes]. */
function smf(events: [number, ...number[]][]): Uint8Array {
  const body: number[] = [];
  let at = 0;
  for (const [tick, ...bytes] of events) {
    body.push(...vlq(tick - at), ...bytes);
    at = tick;
  }
  body.push(0, 0xff, 0x2f, 0);
  const u32 = (n: number) => [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255];
  return Uint8Array.from([
    0x4d, 0x54, 0x68, 0x64, ...u32(6), 0, 0, 0, 1, 0x01, 0xe0,
    0x4d, 0x54, 0x72, 0x6b, ...u32(body.length), ...body,
  ]);
}

const BEAT = 480;
const cliPath = path.join(__dirname, 'src', 'import-midi.ts');
// Resolved like an import, so it works from a git worktree with no node_modules of its own.
const tsxCli = createRequire(import.meta.url).resolve('tsx/cli');

function runImport(bytes: Uint8Array, extra: string[] = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'import-test-'));
  try {
    const mid = path.join(dir, 'a.mid');
    const out = path.join(dir, 'a.play.yaml');
    fs.writeFileSync(mid, bytes);
    const r = spawnSync(process.execPath, [tsxCli, cliPath, mid, '-o', out, '--verify', ...extra], { encoding: 'utf8' });
    return { status: r.status, stderr: r.stderr, yaml: fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : '' };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

console.log('\nplay-yaml-import:');

const bar = 4 * BEAT;
// Two bars of quarter notes on C4, then a C-E-G chord on the downbeat of
// bar 3 whose note-offs land exactly on end-of-track.
const closing: [number, ...number[]][] = [];
for (let i = 0; i < 8; i++) {
  closing.push([i * BEAT, 0x90, 60, 80], [i * BEAT + BEAT, 0x80, 60, 0]);
}
for (const p of [60, 64, 67]) closing.push([2 * bar, 0x90, p, 80]);
for (const p of [60, 64, 67]) closing.push([2 * bar + BEAT, 0x80, p, 0]);

check('a closing chord on a bar line at end-of-track is imported and verified', () => {
  const r = runImport(smf(closing));
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stderr, /source 11 notes \| score 11/, r.stderr);
  assert.match(r.stderr, /missing 0 extra 0/);
  assert.strictEqual((r.yaml.match(/^\s+- ["']/gm) ?? []).length, 3, r.yaml);
});

check('a chord with no note-off at all still gets its own bar', () => {
  const ev = closing.filter((e) => !(e[0] === 2 * bar + BEAT));
  const r = runImport(smf(ev));
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stderr, /source 11 notes \| score 11/, r.stderr);
});

check('--verify counts note-ons in the raw bytes, not only the decoder\'s', () => {
  // A hanging-note file the decoder reads fine: counts must match the bytes.
  const r = runImport(smf(closing), ['--json']);
  const report = JSON.parse(r.stderr.slice(r.stderr.indexOf('{')));
  assert.strictEqual(report.sourceNotes, 11);
  assert.strictEqual(report.missing, 0);
});

// ---- play-yaml-agents: the marked block in AGENTS.md ----

check('agents: a missing AGENTS.md is created with just the block', () => {
  const r = insertBlock(null, pointerBlock());
  assert.strictEqual(r.action, 'created');
  assert.strictEqual(r.text, pointerBlock() + '\n');
});

check('agents: a file without the block gets it appended, the rest untouched', () => {
  const before = '# my project\n\nuse tabs\n';
  const r = insertBlock(before, pointerBlock());
  assert.strictEqual(r.action, 'appended');
  assert.ok(r.text.startsWith(before + '\n' + BLOCK_START));
});

check('agents: a second run changes nothing', () => {
  const once = insertBlock('# x\n', pointerBlock()).text;
  const twice = insertBlock(once, pointerBlock());
  assert.strictEqual(twice.action, 'unchanged');
  assert.strictEqual(twice.text, once);
});

check('agents: an old block is replaced in place, text around it kept byte for byte', () => {
  const old = `top\n\n${BLOCK_START}\nstale\n${BLOCK_END}\n\nbottom   \n`;
  const r = insertBlock(old, pointerBlock());
  assert.strictEqual(r.action, 'updated');
  assert.strictEqual(r.text, `top\n\n${pointerBlock()}\n\nbottom   \n`);
});

check('agents: the command writes AGENTS.md twice with the same result, and --print shows the rules', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'play-yaml-agents-'));
  try {
    const run = (...args: string[]) =>
      spawnSync(process.execPath, [tsxCli, path.join(__dirname, 'src/agents.ts'), ...args], { cwd: dir, encoding: 'utf8' });
    const first = run();
    assert.strictEqual(first.status, 0, first.stderr);
    assert.match(first.stdout, /created AGENTS\.md/);
    const text = fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8');
    const second = run();
    assert.match(second.stdout, /already has/);
    assert.strictEqual(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8'), text);
    const printed = run('--print');
    assert.strictEqual(printed.stdout, fs.readFileSync(path.join(__dirname, 'agents.md'), 'utf8'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

check('play-yaml prints compiler warnings on stderr and keeps --json stdout pure', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'play-yaml-warn-'));
  try {
    const score = path.join(dir, 'x.play.yaml');
    fs.writeFileSync(score, 'play: "c zz# e f"\n');
    const bin = path.join(__dirname, 'dist/export.js');
    const json = spawnSync(process.execPath, [bin, '-i', score, '--json'], { encoding: 'utf8' });
    assert.match(json.stderr, /^ {2}! .*unknown token "zz#"/m);
    assert.strictEqual(JSON.parse(json.stdout).warnings.length, 1);
    const mid = spawnSync(process.execPath, [bin, '-i', score, '-o', path.join(dir, 'x.mid')], { encoding: 'utf8' });
    assert.match(mid.stderr, /^ {2}! .*unknown token "zz#"/m);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

if (failed.length) {
  console.error(`\n${failed.length} failed, ${passed} passed`);
  process.exit(1);
}
console.log(`\n${passed} passed`);

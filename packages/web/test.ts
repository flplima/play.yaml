/**
 * test.ts: the transport's pure helpers (where a click lands, which bars loop).
 * The player and the components need a browser; these don't.
 */
import assert from 'assert';
import { barsToBeats, snapToBar, stepBar } from './src/transport';

let passed = 0;
function check(name: string, fn: () => void): void {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n${err instanceof Error ? err.stack : err}`);
    process.exitCode = 1;
  }
}

// 10 bars of 4/4.
check('snapToBar lands on the nearest bar start', () => {
  assert.strictEqual(snapToBar(0, 4, 40), 0);
  assert.strictEqual(snapToBar(1.9, 4, 40), 0);
  assert.strictEqual(snapToBar(2.1, 4, 40), 4);
  assert.strictEqual(snapToBar(13, 4, 40), 12);
});
check('snapToBar stays inside the song', () => {
  assert.strictEqual(snapToBar(-5, 4, 40), 0);
  assert.strictEqual(snapToBar(39.9, 4, 40), 36);
  assert.strictEqual(snapToBar(500, 4, 40), 36);
  assert.strictEqual(snapToBar(3, 4, 0), 0);
});
check('snapToBar follows the measure length', () => {
  assert.strictEqual(snapToBar(7, 3, 30), 6);
  assert.strictEqual(snapToBar(7, 6, 36), 6);
});
check('stepBar moves one bar from anywhere inside a bar', () => {
  assert.strictEqual(stepBar(0, 1, 4, 40), 4);
  assert.strictEqual(stepBar(5.5, 1, 4, 40), 8);
  assert.strictEqual(stepBar(5.5, -1, 4, 40), 0);
  assert.strictEqual(stepBar(8, -1, 4, 40), 4);
});
check('stepBar stops at both ends', () => {
  assert.strictEqual(stepBar(0, -1, 4, 40), 0);
  assert.strictEqual(stepBar(37, 1, 4, 40), 36);
  assert.strictEqual(stepBar(-3, -1, 4, 40), 0);
});
check('barsToBeats turns inclusive 1-based bars into a beat window', () => {
  assert.deepStrictEqual(barsToBeats({ from: 9, to: 12 }, 4, 160), { from: 32, to: 48 });
  assert.deepStrictEqual(barsToBeats({ from: 1, to: 1 }, 3, 30), { from: 0, to: 3 });
});
check('barsToBeats clamps to the song and fixes a reversed range', () => {
  assert.deepStrictEqual(barsToBeats({ from: 9, to: 50 }, 4, 40), { from: 32, to: 40 });
  assert.deepStrictEqual(barsToBeats({ from: 0, to: 2 }, 4, 40), { from: 0, to: 8 });
  assert.deepStrictEqual(barsToBeats({ from: 5, to: 2 }, 4, 40), { from: 16, to: 20 });
});
check('barsToBeats is undefined when the song no longer reaches the range', () => {
  assert.strictEqual(barsToBeats({ from: 11, to: 12 }, 4, 40), undefined);
});

console.log(`${passed} checks passed.`);

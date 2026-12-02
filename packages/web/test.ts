/**
 * test.ts: the pure helpers of the transport (where a click lands, which bars loop)
 * and of number scrubbing. The player and the components need a browser; these don't.
 */
import assert from 'assert';
import { applyEdits, parseYamlWithSource, setValue } from '@play.yaml/core';
import { dragValue, findTargets, mapCursor, numberSpec, stepSize, stepValue } from './src/scrubValue';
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

// ── scrubbing numbers ──────────────────────────────────────────────────

const spec = (key: string) => numberSpec([key])!;

check('numberSpec knows the numeric props of the root, tracks and sections', () => {
  for (const key of ['tempo', 'velocity', 'gate', 'humanize', 'rubato']) assert.ok(numberSpec([key]), key);
  assert.ok(numberSpec(['tracks', 'piano', 'velocity']));
  assert.ok(numberSpec(['tracks', 'hands', 'tracks', 'left', 'octave']));
  assert.ok(numberSpec(['tracks', 'tracks', 'gate']), 'a track that is named tracks');
  assert.ok(numberSpec(['tracks', 'piano', 'humanize', 'time']));
  assert.ok(numberSpec(['sections', 'verse', 'loop']));
  assert.ok(numberSpec(['sections', 'verse', 'piano', 'tempo']));
});
check('numberSpec refuses other keys and places', () => {
  for (const path of [
    ['title'], ['measure'], ['constructor'], ['tempoo'], ['loop'], ['tracks', 'tempo'],
    ['controls', 'expression'], ['tracks', 'piano', 'controls', 'volume'], ['play', 0, 'tempo'],
    ['sections', 'verse', 'tempo'], ['sections', 'verse', 'piano', 'channel'],
  ]) {
    assert.strictEqual(numberSpec(path), undefined, path.join('.'));
  }
});

const SCORE = `title: "72"
tempo: 72   # andante
velocity: "90"
rubato: &r 0.2
tracks:
  piano:
    rubato: *r
    gate: .5
    humanize: { time: 0.02, velocity: 6 }
    play:
      - tempo: 60
      - "1 2 3 4"
  flute:
    octave: 5
    play: "5"
`;

check('findTargets takes plain numbers of props, never play lists, strings or aliased values', () => {
  const targets = findTargets(parseYamlWithSource(SCORE).source);
  assert.deepStrictEqual(
    targets.map((t) => `${t.path.join('.')}=${SCORE.slice(t.from, t.to)}`),
    [
      'tempo=72',
      'tracks.piano.gate=.5',
      'tracks.piano.humanize.time=0.02',
      'tracks.piano.humanize.velocity=6',
      'tracks.flute.octave=5',
    ],
  );
});

check('dragValue steps by the pixels dragged, with the modifier ladder', () => {
  assert.strictEqual(dragValue(72, 100, spec('tempo')), 97);
  assert.strictEqual(dragValue(72, -8, spec('tempo')), 70);
  assert.strictEqual(dragValue(72, 40, spec('tempo'), { shift: true }), 172);
  assert.strictEqual(dragValue(72, 12, spec('tempo'), { alt: true }), 72.3);
  assert.strictEqual(dragValue(72, 12, spec('tempo'), { alt: true, shift: true }), 75);
  assert.strictEqual(dragValue(72, 1, spec('tempo')), 72);
});
check('a whole-number prop never steps by less than 1', () => {
  assert.strictEqual(stepSize(spec('velocity'), { alt: true }), 1);
  assert.strictEqual(stepSize(spec('velocity'), { shift: true }), 10);
  assert.strictEqual(dragValue(90, 9, spec('velocity'), { alt: true }), 93);
});
check('values stop at the compiler bounds, and only where there are some', () => {
  assert.strictEqual(dragValue(90, 10_000, spec('velocity')), 127);
  assert.strictEqual(dragValue(90, -10_000, spec('velocity')), 1);
  assert.strictEqual(dragValue(72, -10_000, spec('tempo')), 1);
  assert.strictEqual(dragValue(0.9, 800, spec('rubato')), 1);
  assert.strictEqual(dragValue(0, -160, spec('octave')), -10);
  assert.strictEqual(dragValue(200, 0, spec('velocity')), 200, 'no movement, no clamp');
});
check('numbers are written without float noise, trailing zeros or exponents', () => {
  assert.strictEqual(String(stepValue(0.1, 2, spec('rubato'))), '0.2');
  assert.strictEqual(String(stepValue(0.9, 10, spec('gate'))), '1');
  assert.strictEqual(String(stepValue(0.29, 1, spec('gate'))), '0.3');
  assert.strictEqual(String(stepValue(0.0000009, -1, spec('strum'), { alt: true })), '-0.000499');
  assert.strictEqual(String(stepValue(-1, 1, spec('octave'))), '0');
});
check('a scrubbed value changes nothing else on its line', () => {
  const edits = setValue(SCORE, ['tempo'], dragValue(72, 100, spec('tempo')));
  assert.strictEqual(applyEdits(SCORE, edits), SCORE.replace('tempo: 72   # andante', 'tempo: 97   # andante'));
});
check('mapCursor keeps the cursor in place around a rewritten number', () => {
  // "72" at 7..9 becomes "105".
  assert.strictEqual(mapCursor(3, 7, 9, 3), 3);
  assert.strictEqual(mapCursor(7, 7, 9, 3), 7);
  assert.strictEqual(mapCursor(8, 7, 9, 3), 8);
  assert.strictEqual(mapCursor(9, 7, 9, 3), 10);
  assert.strictEqual(mapCursor(20, 7, 9, 3), 21);
  assert.strictEqual(mapCursor(9, 7, 10, 1), 8);
});

console.log(`${passed} checks passed.`);

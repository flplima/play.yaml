/**
 * test.ts: the pure helpers of the transport (where a click lands, which bars loop)
 * and of number scrubbing. The player and the components need a browser; these don't.
 */
import assert from 'assert';
import { applyEdits, compileDoc, parseYamlWithSource, setValue } from '@play.yaml/core';
import { dragValue, findTargets, mapCursor, numberSpec, stepSize, stepValue } from './src/scrubValue';
import { barsToBeats, snapToBar, stepBar } from './src/transport';
import { effectiveProps, isNewScore, listTracks, ownValue } from './src/inspect';
import type { EffectiveProp } from './src/inspect';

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

// ── the inspector's effective props ────────────────────────────────────

const INSPECT = `title: Inherit
tempo: 100
dynamic: piano
tracks:
  hands:
    preset: harp
    octave: 3
    set: staccato, oct up
    tracks:
      left:
        velocity: 70
        play: "1"
      right:
        play: "1"
  drums:
    kit: 808
    play: "bd"
  empty:
`;
const inspectDoc = parseYamlWithSource(INSPECT).doc;
const prop = (path: (string | number)[], key: string): EffectiveProp =>
  effectiveProps(inspectDoc, path)!.props.find((p) => p.key === key)!;
const origin = (p: EffectiveProp) => (typeof p.origin === 'string' ? p.origin : p.origin.name);

check('effectiveProps: a key written on the track is its own', () => {
  assert.deepStrictEqual(prop(['tracks', 'hands', 'tracks', 'left'], 'velocity'), { key: 'velocity', value: 70, origin: 'own' });
  assert.deepStrictEqual(prop([], 'tempo'), { key: 'tempo', value: 100, origin: 'own' });
});
check('effectiveProps: a key on the document is inherited from "song"', () => {
  const tempo = prop(['tracks', 'drums'], 'tempo');
  assert.strictEqual(tempo.value, 100);
  assert.deepStrictEqual(tempo.origin, { from: [], name: 'song' });
});
check('effectiveProps: a nested track inherits through its parent, set: line included', () => {
  const right = ['tracks', 'hands', 'tracks', 'right'];
  assert.strictEqual(prop(right, 'preset').value, 'harp');
  assert.strictEqual(origin(prop(right, 'preset')), 'hands');
  // octave: 3, then "oct up" on the same track.
  assert.deepStrictEqual(prop(right, 'octave'), { key: 'octave', value: 4, origin: { from: ['tracks', 'hands'], name: 'hands' }, via: 'set' });
  assert.strictEqual(prop(right, 'gate').value, 0.4);
  assert.strictEqual(prop(right, 'gate').via, 'set');
});
check('effectiveProps: a set: line on the track itself is own, by set', () => {
  assert.deepStrictEqual(prop(['tracks', 'hands'], 'octave'), { key: 'octave', value: 4, origin: 'own', via: 'set' });
});
check('effectiveProps: unset props take the compiler defaults', () => {
  assert.deepStrictEqual(prop(['tracks', 'drums'], 'scale'), { key: 'scale', value: 'c major', origin: 'default' });
  assert.deepStrictEqual(prop([], 'preset'), { key: 'preset', value: 'piano', origin: 'default' });
  assert.deepStrictEqual(prop([], 'strum'), { key: 'strum', value: 0.03, origin: 'default' });
  assert.strictEqual(prop(['tracks', 'empty'], 'tempo').value, 100, 'a track written with nothing under it');
});
check('effectiveProps: velocity comes from a dynamic, unless a velocity is written above it', () => {
  const drums = prop(['tracks', 'drums'], 'velocity');
  assert.deepStrictEqual(drums, { key: 'velocity', value: 48, origin: { from: [], name: 'song' }, via: 'dynamic' });
  assert.strictEqual(prop([], 'velocity').origin, 'own');
  assert.strictEqual(prop(['tracks', 'hands', 'tracks', 'left'], 'velocity').value, 70);
});
check('effectiveProps: a kit sends the track to channel 10 with no program', () => {
  assert.deepStrictEqual(prop(['tracks', 'drums'], 'channel'), { key: 'channel', value: 10, origin: 'own', via: 'kit' });
  assert.strictEqual(prop(['tracks', 'drums'], 'program').value, undefined);
  assert.deepStrictEqual(prop(['tracks', 'hands'], 'program'), { key: 'program', value: 46, origin: 'own', via: 'preset' });
});
check('effectiveProps agrees with the compiler on what it plays', () => {
  const song = compileDoc(inspectDoc as never);
  for (const track of song.tracks) {
    const path = track.name === 'drums' ? ['tracks', 'drums'] : ['tracks', 'hands', 'tracks', track.name];
    const program = prop(path, 'program').value;
    assert.strictEqual(program, track.program, `${track.name} program`);
    assert.strictEqual(prop(path, 'preset').value, track.preset, `${track.name} preset`);
    const velocity = prop(path, 'velocity').value;
    assert.strictEqual(velocity, track.timeline[0].velocity, `${track.name} velocity`);
  }
});
check('effectiveProps is undefined where there is no track', () => {
  assert.strictEqual(effectiveProps(inspectDoc, ['tracks', 'nope']), undefined);
  assert.strictEqual(effectiveProps(inspectDoc, ['tracks']), undefined);
  assert.strictEqual(effectiveProps(inspectDoc, ['title', 'x']), undefined);
});
check('effectiveProps reports a set: line core refuses and goes on', () => {
  const doc = parseYamlWithSource('set: wibble wobble\ntracks:\n  a:\n    tempo: 90\n    play: "1"\n').doc;
  const result = effectiveProps(doc, ['tracks', 'a'])!;
  assert.strictEqual(result.problems.length, 1);
  assert.strictEqual(result.props.find((p) => p.key === 'tempo')!.value, 90);
});
check('listTracks walks the tree in written order', () => {
  assert.deepStrictEqual(listTracks(inspectDoc).map((t) => `${t.depth}:${t.name}`),
    ['0:song', '1:hands', '2:left', '2:right', '1:drums', '1:empty']);
});
check('ownValue reads only what the track writes', () => {
  assert.deepStrictEqual(ownValue(inspectDoc, ['tracks', 'hands'], 'octave'), { present: true, value: 3 });
  assert.deepStrictEqual(ownValue(inspectDoc, ['tracks', 'hands'], 'tempo'), { present: false, value: undefined });
});
check('isNewScore tells an edit from another score', () => {
  assert.strictEqual(isNewScore(INSPECT, INSPECT.replace('tempo: 100', 'tempo: 120')), false);
  assert.strictEqual(isNewScore(INSPECT, INSPECT.replace('    octave: 3\n', '')), false);
  assert.strictEqual(isNewScore(INSPECT, SCORE), true);
  assert.strictEqual(isNewScore(INSPECT, INSPECT), false);
});

console.log(`${passed} checks passed.`);

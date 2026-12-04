/**
 * test.ts: the pure helpers of the transport (where a click lands, which bars loop)
 * and of number scrubbing. The player and the components need a browser; these don't.
 */
import assert from 'assert';
import { applyEdits, compileDoc, parseYamlWithSource, setValue } from '@play.yaml/core';
import { dragValue, findTargets, mapCursor, numberSpec, stepSize, stepValue } from './src/scrubValue';
import { barsToBeats, snapToBar, stepBar } from './src/transport';
import { controlOf, effectiveProps, isNewScore, listTracks, ownValue } from './src/inspect';
import type { EffectiveProp } from './src/inspect';
import { CompletionContext } from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import { DIRECTIVE_PROPS, ROOT_KEYS, TRACK_KEYS } from '@play.yaml/core';
import { completeScore, hoverScore } from './src/codeAssist';
import { cursorAt } from './src/codeContext';
import { KEY_DOCS } from './src/codeDocs';
import { barRangesAt } from './src/swapFlash';
import { controlNames, curveOf, tempoCurve, trackLanes } from './src/lanesModel';
import { searchCommands } from './src/commandSearch';
import { barAtCursor, buildNoteSpans } from './src/noteSpans';
import {
  barBlocks, barLeaves, fillRest, joinLeaf, measureEdit, namesOctave, restLeaf, spellNote, splitLeaf, transposeLeaf,
  writtenMidi,
} from './src/noteEdit';
import { barEdit, budgetSuffix, ifCompiles, lineEdits, scoreErrors } from './src/aiEdits';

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

// ── completions, hover docs and the live keys ──────────────────────────

/** Split `|here|` marks: the text without the `‸`, and where it was. */
function at(marked: string): [string, number] {
  const pos = marked.indexOf('‸');
  assert.ok(pos >= 0, 'no cursor mark');
  return [marked.slice(0, pos) + marked.slice(pos + 1), pos];
}
/** The labels offered at the cursor, as CodeMirror would narrow them by prefix. */
function offered(marked: string, explicit = false): string[] {
  const [doc, pos] = at(marked);
  const result = completeScore(new CompletionContext(EditorState.create({ doc }), pos, explicit));
  if (!result) return [];
  const typed = doc.slice(result.from, pos);
  return result.options.map((o) => o.label).filter((label) => label.startsWith(typed));
}
function includes(list: string[], ...wanted: string[]): void {
  for (const w of wanted) assert.ok(list.includes(w), `${w} missing from ${list.slice(0, 20).join(', ')}…`);
}

check('keys: the document, a track, a section, a section track, a directive', () => {
  includes(offered('te‸'), 'tempo', 'tempo text');
  includes(offered('tempo: 90\ntracks:\n  piano:\n    pre‸'), 'preset');
  assert.deepStrictEqual(offered('tracks:\n  piano:\n    compos‸'), [], 'composer is only for the root');
  assert.deepStrictEqual(offered('tracks:\n  pia‸'), [], 'a track name is the writer’s own');
  includes(offered('tracks:\n  sax: { preset: flute }\nsections:\n  intro:\n    ‸', true), 'loop', 'wait', 'sax');
  includes(offered('sections:\n  intro:\n    sax:\n      ga‸'), 'gate');
  assert.deepStrictEqual(offered('sections:\n  intro:\n    sax:\n      prese‸'), []);
  includes(offered('play:\n  - "c d"\n  - se‸'), 'set', 'seed');
  includes(offered('play:\n  - arp: { chord: Dm7, mo‸'), 'mode');
  includes(offered('controls:\n  exp‸'), 'expression');
  includes(offered('tracks:\n  a: { pre‸'), 'preset');
});
check('keys already written are not offered again', () => {
  assert.ok(!offered('tempo: 90\n‸', true).includes('tempo'));
});
check('values after a key', () => {
  includes(offered('preset: cel‸'), 'cello', 'celesta');
  includes(offered('tracks:\n  a:\n    preset: ‸'), 'piano', 'violin');
  includes(offered('scale: g ly‸'), 'g lydian');
  includes(offered('key: e‸'), 'eb major');
  includes(offered('dynamic: mezzo‸'), 'mezzoforte', 'mezzopiano');
  includes(offered('articulation: st‸'), 'staccato');
  includes(offered('kit: ‸'), 'acoustic', '808');
  includes(offered('set: legato, ped‸'), 'pedal per bar');
  includes(offered('set: [legato, dol‸'), 'dolce');
  includes(offered('tracks:\n  v: { preset: cho‸ }'), 'choir');
  includes(offered('play:\n  - arp:\n      mode: up‸'), 'updown');
});
check('music: marks and drums where they are written, quiet among notes', () => {
  includes(offered('play:\n  - "dol‸"'), 'dolce');
  includes(offered('play:\n  - "dolce, cresc‸"'), 'crescendo');
  includes(offered('play: "1 2 ||leg‸'), 'legato');
  includes(offered('play: |\n  c d e f\n  stac‸'), 'staccato');
  includes(offered('kit: acoustic\ntracks:\n  d:\n    play:\n      - "bd ~ s‸"'), 'sd');
  includes(offered('tracks:\n  drums: { kit: 808 }\nsections:\n  a:\n    drums:\n      play: ["bd h‸"]'), 'hh');
  assert.deepStrictEqual(offered('play:\n  - "c d e‸"'), []);
  assert.deepStrictEqual(offered('play: |\n  c d‸'), []);
});
check('nothing in comments, lyrics, titles, or after a word typed in full', () => {
  assert.deepStrictEqual(offered('tempo: 90 # pre‸'), []);
  assert.deepStrictEqual(offered('lyrics: |\n  dol‸'), []);
  assert.deepStrictEqual(offered('title: Pre‸'), []);
  assert.deepStrictEqual(offered('sections:\n  a:\n    loop: false‸'), []);
});
check('cursorAt reads a list written at its key’s own indent', () => {
  const [doc, pos] = at('tracks:\n  a:\n    play:\n    - "c"\n    - ‸');
  assert.deepStrictEqual(cursorAt(doc, pos)!.path, ['tracks', 'a', 'play', '-']);
  const [after, p] = at('tracks:\n  a:\n    play:\n    - "c"\n    gate‸');
  assert.deepStrictEqual(cursorAt(after, p)!.path, ['tracks', 'a']);
});
check('hover explains keys and known words', () => {
  const hover = (marked: string) => hoverScore(...at(marked));
  assert.strictEqual(hover('te‸mpo: 90')!.body, KEY_DOCS.tempo);
  assert.strictEqual(hover('tracks:\n  a:\n    pre‸set: cello')!.title, 'preset');
  assert.match(hover('preset: cel‸lo')!.body, /Orchestra/);
  assert.match(hover('dynamic: for‸te')!.body, /velocity 96/);
  assert.strictEqual(hover('set: legato, molto vib‸rato')!.title, 'molto vibrato');
  assert.strictEqual(hover('set: crescendo to for‸te over 2')!.title, 'forte');
  assert.match(hover('play:\n  - "dol‸ce"')!.body, /Character/);
  assert.match(hover('kit: 808\nplay: "bd s‸d"')!.body, /snare/);
  assert.match(hover('scale: g lyd‸ian')!.body, /0 2 4 6/);
  assert.strictEqual(hover('play: "c d‸ e"'), null);
  assert.strictEqual(hover('tracks:\n  tem‸po:\n    play: c'), null, 'a track name');
  assert.strictEqual(hover('title: for‸te'), null);
  assert.strictEqual(hover('tempo: 90 # for‸te'), null);
});
check('every key the compiler takes has a hover line', () => {
  for (const key of [...TRACK_KEYS, ...ROOT_KEYS, ...DIRECTIVE_PROPS]) assert.ok(KEY_DOCS[key], key);
});
check('barAtCursor finds the bar to play from', () => {
  const score = 'tempo: 90\ntracks:\n  a:\n    play:\n      - "c d e f"\n      - "g a b c"  # two\n      - "~ ~ ~ ~"\n  b:\n    wait: 4\n    play:\n      - "1"\n';
  const beat = (needle: string, offset = 0) => barAtCursor(score, score.indexOf(needle) + offset);
  assert.strictEqual(beat('tempo'), 0);
  assert.strictEqual(beat('"c d', 3), 0);
  assert.strictEqual(beat('g a'), 4);
  assert.strictEqual(beat('# two'), 4);
  assert.strictEqual(beat('~ ~'), 8);
  assert.strictEqual(beat('b:'), 16);
  assert.strictEqual(barAtCursor(score, score.length), 16);
});

check('a live edit flashes the measure of every track that starts on its bar', () => {
  const score = 'tempo: 120\ntracks:\n  rh:\n    play:\n      - "c d e f"\n      - "g a b c5"\n  lh:\n    play:\n      - "c3 ~"\n      - "g3 ~"\n';
  const texts = (beat: number) => barRangesAt(score, beat).map((r) => score.slice(r.from, r.to));
  assert.deepStrictEqual(texts(4), ['g a b c5', 'g3 ~']);
  assert.deepStrictEqual(texts(0), ['c d e f', 'c3 ~']);
  assert.deepStrictEqual(texts(8), []);
});

// ── timeline rows: note previews and auditions ─────────────────────────
import { auditionTracks, notePreview, uniformBars as tlUniformBars } from './src/timelineModel';

check('notePreview places notes on the bar grid with their pitch range', () => {
  const song = compileDoc(parseYamlWithSource('measure: 4/4\nplay: ["c5 e5 g5 c6", "d5"]').doc as never);
  const p = notePreview(song.tracks[0], tlUniformBars(song.lengthBeats, 4));
  assert.strictEqual(p.count, 5);
  assert.strictEqual(p.low, 72);
  assert.strictEqual(p.high, 84);
  assert.deepStrictEqual([p.notes[0], p.notes[2]], [0, 72]);
  assert.ok(p.notes[1] > 0 && p.notes[1] <= 0.25);
  assert.strictEqual(p.notes[12], 1); // the fifth note starts bar 2
});

check('auditionTracks finds a track and its nested ones by path', () => {
  const text = 'tracks:\n  a:\n    play: "c d"\n  g:\n    tracks:\n      x:\n        play: "e"\n      y:\n        play: "f"\n';
  const song = compileDoc(parseYamlWithSource(text).doc as never);
  assert.deepStrictEqual(auditionTracks(song, text, ['tracks', 'a']), ['a']);
  assert.deepStrictEqual(auditionTracks(song, text, ['tracks', 'g']).sort(), ['x', 'y']);
  assert.deepStrictEqual(auditionTracks(song, text, ['tracks', 'nope']), []);
});

// ── the timeline's lanes ─────────────────────────────────────────────────
const laneSong = (play: string, extra = '') =>
  compileDoc(parseYamlWithSource(`tempo: 120\nmeasure: 4/4\ntracks:\n  a:\n    preset: violin\n${extra}    play:\n${play}`).doc as never);

check('tempoCurve draws a jump as a step and a ramp as a slope', () => {
  const { points, dots } = tempoCurve(120, [{ time: 4, bpm: 90, rampBeats: 0 }, { time: 8, bpm: 60, rampBeats: 4 }], 16);
  assert.deepStrictEqual(points.map((p) => [p.beat, p.value]), [[0, 120], [4, 120], [4, 90], [8, 90], [12, 60], [16, 60]]);
  assert.deepStrictEqual(dots.map((p) => [p.beat, p.value]), [[0, 120], [4, 90], [12, 60]]);
});
check('tempoCurve of a steady song is one flat line', () => {
  assert.deepStrictEqual(tempoCurve(96, [], 8).points, [{ beat: 0, value: 96 }, { beat: 8, value: 96 }]);
});
check('curveOf holds a lone change and slopes a run of them', () => {
  const at = (...v: [number, number][]) => v.map(([beat, value]) => ({ beat, value }));
  assert.deepStrictEqual(curveOf(at([0, 40], [1, 40], [2, 100]), 4).points, at([0, 40], [1, 40], [1, 40], [2, 40], [2, 100], [4, 100]));
  assert.deepStrictEqual(curveOf(at([0, 40], [1, 60], [2, 80]), 4).points, at([0, 40], [1, 60], [2, 80], [4, 80]));
});
check('a control glide is one slope from where it starts', () => {
  const song = laneSong('      - set: volume 0\n      - "c ~ ~ ~"\n      - "c ~ ~ ~"\n      - set: fade in over 1\n      - "c ~ ~ ~"\n');
  const volume = trackLanes(song.tracks[0], controlNames(null, []), 12).find((l) => l.label === 'volume')!;
  assert.deepStrictEqual(volume.points.slice(0, 3).map((p) => [p.beat, p.value]), [[0, 0], [8, 0], [8.5, 16]]);
});
check('trackLanes lists only what changes', () => {
  const steady = laneSong('      - "c d e f"\n');
  assert.deepStrictEqual(trackLanes(steady.tracks[0], new Map(), 4), []);
  const moving = laneSong(
    '      - set: crescendo to fortissimo over 1\n      - "c d e f"\n      - "g ~ ~ ~"\n',
    '    velocity: 40\n    controls: { bow_arm: 11, expression: 11 }\n',
  );
  const lanes = trackLanes(moving.tracks[0], controlNames(null, []), 8);
  assert.deepStrictEqual(lanes.map((l) => l.key), ['velocity', 'cc11']);
  assert.deepStrictEqual([lanes[0].low, lanes[0].high], [40, 112]);
});
check('controlNames prefers the names the score declares, inherited down the path', () => {
  const doc = { controls: { glow: 30 }, tracks: { a: { controls: { shine: { cc: 31 } } } } };
  const names = controlNames(doc, ['tracks', 'a']);
  assert.deepStrictEqual([names.get(30), names.get(31), names.get(64), names.get(11)], ['glow', 'shine', 'pedal', 'expression']);
});

check('the command palette ranks title matches first and recent ones among equals', () => {
  const commands = [
    { id: 'a', title: 'Open example: Für Elise', keywords: 'Beethoven piano' },
    { id: 'b', title: 'Show Piano roll tab', keywords: 'view' },
    { id: 'c', title: 'Download MIDI', keywords: 'export' },
    { id: 'd', title: 'Download MP3', keywords: 'export audio' },
  ];
  const ids = (query: string, recent: string[] = []) => searchCommands(commands, query, recent).map((c) => c.id);
  assert.deepStrictEqual(ids(''), ['a', 'b', 'c', 'd']);
  assert.deepStrictEqual(ids('', ['d', 'gone', 'c']), ['d', 'c', 'a', 'b']);
  assert.deepStrictEqual(ids('piano'), ['b', 'a']);
  assert.deepStrictEqual(ids('fur elise'), ['a']);
  assert.deepStrictEqual(ids('dl'), ['c', 'd']);
  assert.deepStrictEqual(ids('prt'), ['b']);
  assert.deepStrictEqual(ids('export', ['d']), ['d', 'c']);
  assert.deepStrictEqual(ids('piano nothing'), []);
});

check('knobs and faders know what they can turn', () => {
  const doc = { velocity: 70, tracks: { a: { set: 'velocity 50' }, b: { velocity: 90, humanize: { time: 0.01 } } } };
  const of = (name: string, key: string) =>
    controlOf(effectiveProps(doc, ['tracks', name])!.props.find((p) => p.key === key)!);
  assert.deepStrictEqual(of('b', 'velocity'), { value: 90, own: true, locked: undefined });
  assert.deepStrictEqual(of('b', 'rubato'), { value: 0, own: false, locked: undefined });
  assert.ok(of('a', 'velocity').locked, "its own set: line wins over a written key");
  assert.ok(of('b', 'humanize').locked, 'a mapping is not one number');
  assert.strictEqual(of('a', 'humanize').value, undefined);
});
// ---- aiEdits: the AI proxy's answers as text edits ----

check('AI line edits replace and remove whole lines, and refuse bad ranges', () => {
  const text = 'a\nb\nc\nd';
  const run = (edits: { fromLine: number; toLine: number; text: string }[]) => {
    const out = lineEdits(text, edits);
    return out && applyEdits(text, out);
  };
  assert.strictEqual(run([{ fromLine: 2, toLine: 3, text: 'B\nC\nC2' }]), 'a\nB\nC\nC2\nd');
  assert.strictEqual(run([{ fromLine: 4, toLine: 4, text: 'D' }, { fromLine: 1, toLine: 1, text: 'A' }]), 'A\nb\nc\nD');
  assert.strictEqual(run([{ fromLine: 2, toLine: 2, text: '' }]), 'a\nc\nd');
  assert.strictEqual(run([{ fromLine: 4, toLine: 4, text: '' }]), 'a\nb\nc');
  assert.strictEqual(run([{ fromLine: 5, toLine: 5, text: 'x' }]), null);
  assert.strictEqual(run([{ fromLine: 0, toLine: 1, text: 'x' }]), null);
  assert.strictEqual(run([{ fromLine: 3, toLine: 2, text: 'x' }]), null);
  assert.strictEqual(run([{ fromLine: 1, toLine: 2, text: 'x' }, { fromLine: 2, toLine: 3, text: 'y' }]), null);
});

check('an AI answer is applied only if it is one measure string and the score compiles', () => {
  const text = 'tracks:\n  m:\n    play:\n      - "c d"\n';
  const from = text.indexOf('c d');
  assert.deepStrictEqual(barEdit(text, from, from + 3, 'e f'), { from, to: from + 3, insert: 'e f' });
  assert.strictEqual(barEdit(text, from, from + 3, 'e"\ntempo: 3'), null);
  assert.strictEqual(barEdit(text, from, from + 3, 'c '.repeat(200)), null);
  assert.ok(ifCompiles(text, [{ from, to: from + 3, insert: 'e f' }], true));
  // An unreadable token is only a warning: fine for a fix, not for a bar.
  const silent = [{ from, to: from + 3, insert: 'c [d' }];
  assert.ok(ifCompiles(text, silent));
  assert.strictEqual(ifCompiles(text, silent, true), null);
  assert.strictEqual(ifCompiles(text, [{ from: 0, to: 7, insert: 'tracks: [' }]), null);
  assert.deepStrictEqual(scoreErrors('a\nb', [{ severity: 'warning', message: 'w' }, { severity: 'error', message: 'e' }]), [{ line: 1, message: 'e' }]);
  assert.deepStrictEqual([budgetSuffix(0.5), budgetSuffix(0.2)], ['', ' · AI today: 20% left']);
});

// ---- noteEdit: one bar of one track, edited token by token ----

{
  const cores = (m: string) => barLeaves(m, 4).map((l) => `${l.kind}:${l.core}@${l.start}`);
  check('a bar reads into leaves at their beats, groups subdivided and marks skipped', () => {
    assert.deepStrictEqual(cores('g5 _ e5 c5'), ['note:g5@0', 'hold:_@1', 'note:e5@2', 'note:c5@3']);
    assert.deepStrictEqual(cores('{c d} ~ ||oct up|| [c e g] 1'), ['note:c@0', 'note:d@0.5', 'rest:~@1', 'other:[c e g]@2', 'other:1@3']);
    assert.deepStrictEqual(cores('c4: d ~'), ['note:c4@0', 'note:d@2', 'rest:~@3']);
    const blocks = barBlocks(barLeaves('_ _ e ~', 4));
    assert.deepStrictEqual(blocks.map((b) => [b.leaf, b.start, b.end, b.carried]), [[0, 0, 2, true], [2, 2, 3, false]]);
  });

  const edit = (m: string, fn: (m: string, l: ReturnType<typeof barLeaves>, i: number) => string | null, i: number) =>
    fn(m, barLeaves(m, 4), i);
  check('moving a note keeps how it is spelled: octave written or not, sharps or flats', () => {
    assert.strictEqual(edit('g5 _ e5 c5', (m, l, i) => transposeLeaf(m, l, i, 1), 2), 'g5 _ f5 c5');
    assert.strictEqual(edit('g5 _ e5 c5', (m, l, i) => transposeLeaf(m, l, i, -1), 3), 'g5 _ e5 b4');
    assert.strictEqual(edit('c ~ eb ~', (m, l, i) => transposeLeaf(m, l, i, -1), 2), 'c ~ d ~');
    assert.strictEqual(edit('c ~ eb ~', (m, l, i) => transposeLeaf(m, l, i, 1), 0), 'c# ~ eb ~');
    assert.strictEqual(edit('d ~ eb ~', (m, l, i) => transposeLeaf(m, l, i, -1), 2), 'd ~ d ~');
    assert.strictEqual(edit('db e', (m, l, i) => transposeLeaf(m, l, i, 2), 0), 'eb e');
    assert.strictEqual(edit('b c', (m, l, i) => transposeLeaf(m, l, i, 1), 0), 'c^ c');
    assert.strictEqual(edit('_c> d', (m, l, i) => transposeLeaf(m, l, i, 12), 0), 'c> d');
    assert.strictEqual(edit('{c5 d5}: e5', (m, l, i) => transposeLeaf(m, l, i, 12), 1), '{c5 d6}: e5');
    assert.strictEqual(edit('[c e g] d', (m, l, i) => transposeLeaf(m, l, i, 1), 0), null);
  });

  check('a note turns into a rest with its holds; a rest takes a note; split and join', () => {
    assert.strictEqual(edit('g5 _ e5 c5', restLeaf, 0), '~ ~ e5 c5');
    assert.strictEqual(edit('g5: _. e5', restLeaf, 0), '~: ~. e5');
    assert.strictEqual(edit('c> d', restLeaf, 0), '~ d');
    assert.strictEqual(edit('c ~: e', (m, l, i) => fillRest(m, l, i, 'f#5'), 1), 'c f#5: e');
    assert.strictEqual(edit('c ~ e', (m, l, i) => fillRest(m, l, i, '[c e]'), 1), null);
    assert.strictEqual(edit('g _ _ e', splitLeaf, 0), 'g g _ e');
    assert.strictEqual(edit('g: e', splitLeaf, 0), '{g g}: e');
    assert.strictEqual(edit('g> e', splitLeaf, 0), null);
    assert.strictEqual(edit('g _ e: c', joinLeaf, 0), 'g _ _: c');
    assert.strictEqual(edit('g ~ e', joinLeaf, 0), null);
  });

  check('spelling a new note: with its octave, or relative to the track octave', () => {
    assert.strictEqual(spellNote(76, { explicit: true }), 'e5');
    assert.strictEqual(spellNote(63, { explicit: true, flats: true }), 'eb4');
    assert.strictEqual(spellNote(64, { explicit: false }), 'e');
    assert.strictEqual(spellNote(76, { explicit: false }), 'e^');
    assert.strictEqual(spellNote(40, { explicit: false }), 'e--');
    assert.strictEqual(writtenMidi('e--'), 40);
    assert.strictEqual(writtenMidi('_e5'), 64);
    assert.ok(namesOctave('e5') && !namesOctave('e^'));
  });

  check('a measure edit quotes a plain YAML bar once it needs quotes, and every edit compiles', () => {
    const score = 'tracks:\n  a:\n    play:\n      - c5 d5 e5 f5\n      - "g5 _ e5 c5"\n  b:\n    octave: 2\n    play: |\n      c ~ g ~\n';
    const spans: { from: number; to: number; track?: string }[] = [];
    barAtCursor(score, 0);
    buildNoteSpans(score, (b) => spans.push(b));
    assert.deepStrictEqual(spans.map((s) => s.track), ['a', 'a', 'b']);
    const plain = spans[0];
    const cases: [typeof plain, string, string][] = [
      [plain, 'c5 d5 e5 {f5 f5}', '- "c5 d5 e5 {f5 f5}"'],
      [plain, 'c5: d5 e5', '- "c5: d5 e5"'],
      [plain, 'c5 d5 e5 f#5', '- c5 d5 e5 f#5\n'],
      [spans[1], '~ ~ e5 c5', '- "~ ~ e5 c5"'],
      [spans[2], 'c {g g} g ~', '      c {g g} g ~\n'],
    ];
    for (const [span, measure, expected] of cases) {
      const next = applyEdits(score, [measureEdit(score, span.from, span.to, measure)]);
      assert.ok(next.includes(expected), next);
      const { doc, source } = parseYamlWithSource(next);
      compileDoc(doc, { source });
    }
  });
}

import { decodePath, playYamlApiMiddleware } from './serverMiddleware';
import type { IncomingMessage, ServerResponse } from 'http';

{
  check('a malformed URL decodes to undefined instead of throwing', () => {
    assert.strictEqual(decodePath('/a%20b'), '/a b');
    assert.strictEqual(decodePath('/%'), undefined);
    assert.strictEqual(decodePath('/%E0%A4%A'), undefined);
  });

  check('the VPO route answers 400 to a malformed URL instead of crashing', () => {
    const res = { statusCode: 0, body: '', end(text?: string) { this.body = text ?? ''; } };
    let passedOn = false;
    playYamlApiMiddleware({ url: '/vpo/%', method: 'GET' } as IncomingMessage,
      res as unknown as ServerResponse, () => { passedOn = true; });
    assert.strictEqual(res.statusCode, 400);
    assert.ok(!passedOn);
  });
}

{
  const { MAX_SHARE_BYTES, decodeShareHash, encodeShareHash } = await import('./src/share');
  const score = 'play: c d e f\n';
  const roundTrip = await decodeShareHash(await encodeShareHash(score));
  const huge = await encodeShareHash(' '.repeat(MAX_SHARE_BYTES + 1));
  const refused = await decodeShareHash(huge).then(() => '', (error: Error) => error.message);

  check('a share link round-trips, and one that inflates past the cap is refused', () => {
    assert.strictEqual(roundTrip, score);
    assert.match(refused, /too large/);
  });
}

console.log(`${passed} checks passed.`);

'use strict';

/**
 * theory.ts — pitch, scale and meter math. Pure functions, no DSL syntax:
 * everything here answers "what note is that?" rather than "how is it written?"
 */

import { MAX_MEASURE_BEATS } from './limits';

export const DEFAULT_MEASURE = '4/4';
const DEFAULT_SCALE = 'c major';
export const DEFAULT_OCTAVE = 4;

const PITCH_CLASSES: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const NAMES_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export const SCALES: Record<string, number[]> = {
  // The seven Greek modes…
  ionian: [0, 2, 4, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  aeolian: [0, 2, 3, 5, 7, 8, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10],
  // …with the familiar aliases…
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10], // natural minor
  // …and non-diatonic scales: these can hold pitch pairs no Greek mode can
  // (an augmented 2nd, or both forms of a degree side by side).
  'harmonic minor': [0, 2, 3, 5, 7, 8, 11],
  'melodic minor': [0, 2, 3, 5, 7, 9, 11],
  'harmonic major': [0, 2, 4, 5, 7, 8, 11],
  octatonic: [0, 1, 3, 4, 6, 7, 9, 10], // diminished, half-whole
  diminished: [0, 2, 3, 5, 6, 8, 9, 11], // whole-half — the scale of a °7 chord
  'whole tone': [0, 2, 4, 6, 8, 10],
  'bebop dominant': [0, 2, 4, 5, 7, 9, 10, 11],
  'bebop major': [0, 2, 4, 5, 7, 8, 9, 11],
};

/**
 * Chord quality → the scale it implies, in the chord-scale sense: the notes a
 * player would draw on while that chord sounds. Longest suffix wins, so "m7b5"
 * is matched before "m7" and "m".
 */
const CHORD_SCALES: [RegExp, string][] = [
  [/^(m7b5|min7b5|ø7?|halfdim)$/i, 'locrian'],
  [/^(dim7?|°7?|o7)$/i, 'diminished'],
  [/^(m|min|-)(maj|M)7$/i, 'harmonic minor'],
  [/^(m|min|-)(6|69|7|9|11|13)/i, 'dorian'], // m7 and m6 are dorian territory
  // The maj family must outrank the bare-minor catch-all: case-insensitive
  // /^(m…)/ would otherwise swallow "maj7" and turn every major-seventh
  // chord aeolian.
  [/^(maj|M|Δ)(7|9|13)?(#11)$/i, 'lydian'],
  [/^(maj|M|Δ)(7|9|13)/i, 'ionian'],
  [/^(m|min|-)/i, 'aeolian'],
  [/^(aug|\+)/i, 'whole tone'],
  [/^(7|9|11|13|sus|7sus)/i, 'mixolydian'],
  [/^(6|69|add9|)$/i, 'ionian'], // plain triad or 6/add9
];

export interface ScaleInfo {
  rootPc: number;
  intervals: number[];
}

/** "g" + "#"/"b" → pitch class 0-11. */
function rootPitchClass(letter: string, accidental: string | undefined): number {
  let pc = PITCH_CLASSES[letter.toLowerCase()];
  if (accidental === '#') pc += 1;
  if (accidental === 'b') pc -= 1;
  return ((pc % 12) + 12) % 12;
}

/**
 * A chord symbol → the scale it implies ("Dm7" → D dorian, "A7" → A
 * mixolydian, "G#dim7" → G# diminished). A slash bass is accepted and
 * ignored: degrees stay measured from the chord's root.
 */
export function chordToScale(chord: string): ScaleInfo | null {
  const m = /^([a-gA-G])(#|b)?([^/\s]*)(?:\/[a-gA-G][#b]?)?$/.exec(chord.trim());
  if (!m) return null;
  const quality = m[3].replace(/[()]/g, '');
  const found = CHORD_SCALES.find(([re]) => re.test(quality));
  if (!found) return null;
  return { rootPc: rootPitchClass(m[1], m[2]), intervals: SCALES[found[1]] };
}

/** A chord tone: semitones above the root, and letter steps above it (for spelling). */
type Tone = [semis: number, steps: number];
const R: Tone = [0, 0], m3: Tone = [3, 2], M3: Tone = [4, 2], P5: Tone = [7, 4], d5: Tone = [6, 4];
const A5: Tone = [8, 4], M6: Tone = [9, 5], m7: Tone = [10, 6], M7: Tone = [11, 6], d7: Tone = [9, 6];
const M2: Tone = [2, 1], P4: Tone = [5, 3], M9: Tone = [14, 8], b9: Tone = [13, 8], s9: Tone = [15, 8];
const P11: Tone = [17, 10], s11: Tone = [18, 10], M13: Tone = [21, 12];

/** Chord qualities a chord token can name, with the tones each one stacks. */
const CHORD_TONES: Record<string, Tone[]> = {
  '': [R, M3, P5], m: [R, m3, P5], min: [R, m3, P5],
  dim: [R, m3, d5], '°': [R, m3, d5], aug: [R, M3, A5], '+': [R, M3, A5],
  sus2: [R, M2, P5], sus4: [R, P4, P5], sus: [R, P4, P5], '5': [R, P5],
  '6': [R, M3, P5, M6], m6: [R, m3, P5, M6], '69': [R, M3, P5, M6, M9],
  '7': [R, M3, P5, m7], maj7: [R, M3, P5, M7], M7: [R, M3, P5, M7], 'Δ': [R, M3, P5, M7], 'Δ7': [R, M3, P5, M7],
  m7: [R, m3, P5, m7], min7: [R, m3, P5, m7], mM7: [R, m3, P5, M7], mmaj7: [R, m3, P5, M7],
  dim7: [R, m3, d5, d7], '°7': [R, m3, d5, d7], m7b5: [R, m3, d5, m7], 'ø': [R, m3, d5, m7], 'ø7': [R, m3, d5, m7],
  '7sus4': [R, P4, P5, m7], '7sus': [R, P4, P5, m7], aug7: [R, M3, A5, m7], '+7': [R, M3, A5, m7], '7#5': [R, M3, A5, m7],
  '9': [R, M3, P5, m7, M9], maj9: [R, M3, P5, M7, M9], m9: [R, m3, P5, m7, M9], add9: [R, M3, P5, M9],
  '7b9': [R, M3, P5, m7, b9], '7#9': [R, M3, P5, m7, s9],
  '11': [R, P5, m7, M9, P11], m11: [R, m3, P5, m7, M9, P11],
  '13': [R, M3, P5, m7, M9, M13], 'maj7#11': [R, M3, P5, M7, s11],
};

const LETTER_ORDER = ['c', 'd', 'e', 'f', 'g', 'a', 'b'];

/** A spelled note name, lowercase with its octave: `bb3`, `f#4`. */
function spelledName(letter: string, midi: number): string {
  const natural = PITCH_CLASSES[letter];
  let alter = (((midi - natural) % 12) + 12) % 12;
  if (alter > 6) alter -= 12;
  if (Math.abs(alter) > 2) return midiToName(midi).toLowerCase();
  const accidental = alter > 0 ? '#'.repeat(alter) : 'b'.repeat(-alter);
  return `${letter}${accidental}${Math.floor((midi - alter) / 12) - 1}`;
}

/**
 * A chord token (`C`, `Dm7`, `G7/B`, `Bbmaj7`) → its notes, spelled and
 * stacked up from the root at `octave`. A slash bass sounds below the root.
 * A chord token starts with a capital letter; note names are lowercase, so
 * a stray capitalised word can never sound as a note. Null when the token is
 * not a chord.
 */
export function chordNotes(token: string, octave: number = DEFAULT_OCTAVE): string[] | null {
  const m = /^([A-G])(#|b)?([^/]*)(?:\/([A-G])(#|b)?)?$/.exec(token.trim());
  if (!m) return null;
  const tones = CHORD_TONES[m[3]];
  if (!tones) return null;
  const rootLetter = m[1].toLowerCase();
  const rootMidi = (octave + 1) * 12 + PITCH_CLASSES[rootLetter] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
  const rootIndex = LETTER_ORDER.indexOf(rootLetter);
  const notes = tones.map(([semis, steps]) =>
    spelledName(LETTER_ORDER[(rootIndex + steps) % 7], rootMidi + semis));
  if (m[4]) {
    const bassLetter = m[4].toLowerCase();
    const bassPc = PITCH_CLASSES[bassLetter] + (m[5] === '#' ? 1 : m[5] === 'b' ? -1 : 0);
    const bass = rootMidi - ((((rootMidi - bassPc) % 12) + 12) % 12 || 12);
    notes.unshift(spelledName(bassLetter, bass));
  }
  return notes;
}

/**
 * "g major" / "eb minor" / "g lydian" / "a" (major implied) → root pitch
 * class + intervals. Any Greek mode name works alongside major/minor, and
 * unique prefixes of at least 3 letters abbreviate ("g mix", "c lyd").
 * A chord symbol works too — it implies its chord-scale.
 */
export function parseScale(scale: string | undefined): ScaleInfo {
  const text = String(scale ?? DEFAULT_SCALE).trim();
  const m = /^([a-gA-G])(#|b)?((?:\s+[a-z]+)*)$/i.exec(text);
  const mode = (m?.[3] || 'major').trim().toLowerCase().replace(/\s+/g, ' ');
  let intervals = m && SCALES[mode];
  if (m && !intervals) {
    // Word-wise abbreviation: each word (≥3 letters) prefixes the key's word,
    // e.g. "harm min" → "harmonic minor", "mix" → "mixolydian".
    const words = mode.split(' ');
    const matches = Object.keys(SCALES).filter((k) => {
      const kw = k.split(' ');
      return kw.length === words.length && words.every((w, i) => w.length >= 3 && kw[i].startsWith(w));
    });
    if (matches.length > 0 && new Set(matches.map((k) => SCALES[k].join(','))).size === 1) {
      intervals = SCALES[matches[0]];
    }
  }
  if (!m || !intervals) {
    // Not a scale name — it may be a chord symbol, which implies one.
    const fromChord = chordToScale(text);
    if (fromChord) return fromChord;
    throw new Error(
      `Invalid scale "${scale}" — expected a scale ("g major", "g lydian") or a ` +
        `chord symbol ("Dm7", "A7", "G#dim7").`,
    );
  }
  return { rootPc: rootPitchClass(m[1], m[2]), intervals };
}

/**
 * Scale-degree token ("1", "8", "4#", "7b", "0", "-1", "5^", "5-") → MIDI
 * number, or null if the token isn't a degree. Degree 1 is the scale root at
 * `baseOctave`; degrees past the scale length keep climbing (8 = root an
 * octave up), degrees at 0 or below step under the root (0 = one scale step
 * below 1), and trailing ^/+/- shift whole octaves.
 */
const DEGREE = /^(-?\d+)(#|b)?([+^-]*)$/;

/** Does this token read as a scale degree (`1`, `4#`, `-2`, `5^^`)? */
export function isDegreeToken(token: string): boolean {
  return DEGREE.test(token.trim());
}

export function degreeToMidi(token: string, scale: ScaleInfo, baseOctave: number): number | null {
  const m = DEGREE.exec(token.trim());
  if (!m) return null;
  const n = parseInt(m[1], 10) - 1;
  const len = scale.intervals.length;
  const idx = ((n % len) + len) % len;
  const shift = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
  return (
    (baseOctave + 1) * 12 + scale.rootPc +
    scale.intervals[idx] + 12 * Math.floor(n / len) + shift +
    12 * octaveShift(m[3])
  );
}

/**
 * Trailing octave modifiers → net octave shift.
 * `^` and `+` each raise an octave, `-` lowers one; they stack (`^^` = +2).
 */
function octaveShift(modifiers: string): number {
  let shift = 0;
  for (const ch of modifiers) {
    if (ch === '^' || ch === '+') shift += 1;
    else if (ch === '-') shift -= 1;
  }
  return shift;
}

/** "c" / "eb3" / "F#2" / "c^" / "g-" → MIDI number, or null if not a note. */
export function noteToMidi(token: string, defaultOctave: number = DEFAULT_OCTAVE): number | null {
  const m = /^([a-gA-G])(#{1,2}|b{1,2})?(-?\d)?([+^-]*)$/.exec(token.trim());
  if (!m) return null;
  let pc = PITCH_CLASSES[m[1].toLowerCase()];
  if (m[2]) pc += (m[2][0] === '#' ? 1 : -1) * m[2].length;
  const octave = m[3] !== undefined ? parseInt(m[3], 10) : defaultOctave;
  return (octave + 1) * 12 + pc + 12 * octaveShift(m[4]);
}

/**
 * How a note name spells the pitch it sounds: `d#4` is D sharp, `eb4` E
 * flat, `b#3` B sharp. Undefined when the token is not a note name, or when
 * `midi` is no longer that pitch class (a transposition by other than whole
 * octaves keeps the sound and loses the letter).
 */
export function letterSpelling(token: string, midi: number): { letter: string; alter: number } | undefined {
  const m = /^([a-gA-G])(#{1,2}|b{1,2})?(-?\d)?[+^-]*$/.exec(token.trim());
  if (!m) return undefined;
  const alter = m[2] ? (m[2][0] === '#' ? 1 : -1) * m[2].length : 0;
  const natural = PITCH_CLASSES[m[1].toLowerCase()];
  if ((((natural + alter - midi) % 12) + 12) % 12 !== 0) return undefined;
  return { letter: m[1].toUpperCase(), alter };
}

/** Pitch class (any integer; wraps) → sharp name ("G#"). */
export function pitchClassName(pc: number): string {
  return NAMES_SHARP[((pc % 12) + 12) % 12];
}

/** MIDI number → canonical sharp name ("G3"). */
export function midiToName(midi: number): string {
  return pitchClassName(midi) + (Math.floor(midi / 12) - 1);
}

/** "4/4" | "3/4" | 5 → measure length in quarter-note beats. */
export function measureToBeats(measure: string | number | undefined): number {
  if (measure == null) measure = DEFAULT_MEASURE;
  if (typeof measure === 'number') return checkBeats(measure, measure);
  const m = /^(\d+)\s*\/\s*(\d+)$/.exec(String(measure).trim());
  if (!m) {
    const n = Number(measure);
    if (Number.isFinite(n) && n > 0) return checkBeats(n, measure);
    throw new Error(`Invalid measure "${measure}" — expected "4/4" or a beat count.`);
  }
  return checkBeats(parseInt(m[1], 10) * (4 / parseInt(m[2], 10)), measure);
}

/** A measure too long (or not a number at all) is refused. */
function checkBeats(beats: number, written: string | number): number {
  if (beats <= MAX_MEASURE_BEATS) return beats;
  throw new Error(`The measure "${written}" is too long; the limit is ${MAX_MEASURE_BEATS} beats.`);
}

/**
 * The meter as notated, but only when writing it down is the only way to keep
 * it. A beat count reconstructs 3/8 (1.5) and 9/8 (4.5) unambiguously as the
 * smallest denominator that makes the numerator whole; it cannot tell 12/8
 * from 6/4 or 2/2 from 4/4, because those are whole numbers of quarters.
 * Returns undefined for everything recoverable, so the compiled shape of a
 * plain 4/4 score does not grow a field.
 */
export function notatedMeter(measure: string | number | undefined): string | undefined {
  if (typeof measure !== 'string') return undefined;
  const m = /^(\d+)\s*\/\s*(\d+)$/.exec(measure.trim());
  if (!m) return undefined;
  const denominator = parseInt(m[2], 10);
  if (denominator === 4) return undefined;
  return Number.isInteger(measureToBeats(measure)) ? `${parseInt(m[1], 10)}/${denominator}` : undefined;
}

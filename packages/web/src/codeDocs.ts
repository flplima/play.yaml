/**
 * codeDocs.ts: the one line the Code tab says about each key and word, in
 * completions and on hover. The numbers come from core's own tables, so they
 * cannot drift; docs/reference.md has the long version.
 */
import {
  ARTICULATIONS, CONTROL_TERMS, DRUMS, DYNAMICS, EXPRESSIONS, PEDAL_PATTERNS, PRESET_PROGRAMS, RUBATO_TERMS,
  SYNTH_PRESETS, TEMPO_GRADUAL, TEMPO_MARKS, TEMPO_RELATIVE, VPO_ALIASES, VPO_INSTRUMENTS, parseScale,
} from '@play.yaml/core';
import type { MappingKind } from './codeContext';

/** Every key a score can write, said once. */
export const KEY_DOCS: Record<string, string> = {
  title: 'The name of the piece.',
  composer: 'Printed on the sheet music, under the title.',
  key: 'The printed key signature. Never changes what plays.',
  'tempo text': 'A tempo word printed over the first bar.',
  'metronome marks': 'Which metronome marks the page prints: all, opening or none.',
  sections: 'Named parts of the song, played in the order written.',
  tracks: 'Child tracks. They inherit every prop but play:.',
  play: 'The music: one measure per line or list item.',
  lyrics: 'Words under the notes, one syllable per struck note.',
  wait: 'Whole bars of rest before coming in.',
  loop: 'true repeats forever, a number plays that many times, false once.',
  set: 'Words that patch several props: a scale, an octave, expression marks.',
  tempo: 'Beats per minute.',
  measure: 'The meter, like 4/4, or a number of beats.',
  preset: 'The instrument or synth sound.',
  scale: 'The scale that degrees (1 2 3) are read from.',
  octave: 'The octave of a note written without one.',
  transpose: 'Semitones added to every pitch that sounds.',
  channel: 'MIDI channel, 1 to 16.',
  program: 'General MIDI program number for export.',
  velocity: 'How hard notes are struck, 1 to 127.',
  gate: 'Share of its slot a note sounds. Above 1 notes overlap.',
  rubato: 'How freely the beat breathes, 0 (strict) to 1.',
  dynamic: 'A dynamic or character word: the worded velocity.',
  articulation: 'An articulation word: the worded gate.',
  release: 'Ease off into rests: beats, or {over, to, gap}.',
  controls: 'Named MIDI controls: name to CC number, or {cc, range}.',
  strum: 'Beats between the notes of a rolled chord.',
  voices: 'How many notes of a rolled chord keep sounding.',
  strumTail: 'Beats a displaced note of a roll rings on.',
  kit: 'Makes this a drum track: tokens are drum names.',
  pedal: 'A running pedalling pattern. Usually written in set:.',
  seed: 'Reshuffles chance, humanize and the generators.',
  chance: 'Probability that each note sounds, 0 to 1.',
  humanize: 'Seeded looseness in timing and velocity.',
  velocityRange: 'Maps velocities into a band, like [64, 112].',
  // Generators and play-list items
  spread: 'Euclidean rhythm: layers spread over a grid of steps.',
  arp: 'One bar of arpeggiated chord tones.',
  walk: 'A seeded walk over the scale, in degrees.',
  alternate: 'A different bar on each pass of a repeat.',
  steps: 'How many notes or grid steps the bar has.',
  chord: 'The chord whose tones are arpeggiated.',
  notes: 'The notes to arpeggiate, listed.',
  tones: 'Which scale degrees of the chord to use.',
  mode: 'The order: up, down, updown, downup, converge, diverge, random.',
  octaves: 'How many octaves the arpeggio covers.',
  start: 'The degree the walk starts on.',
  moves: 'The steps the walk may take.',
  weights: 'How likely each move is.',
  span: '[low, high] degrees the walk stays within.',
  // Nested mappings
  cc: 'MIDI controller number.',
  range: 'The values the control may use: a ceiling, a band or a curve.',
  min: 'Lowest CC value.',
  max: 'Highest CC value.',
  time: 'Largest timing shift, in beats.',
  over: 'Beats the release takes.',
  to: 'How far down the release goes, 0 to 1.',
  gap: 'Only release into rests at least this many beats long.',
};

/** Keys that mean something else inside a particular mapping. */
const BY_KIND: Partial<Record<MappingKind, Record<string, string>>> = {
  humanize: { velocity: 'Largest velocity shift.' },
  spread: { steps: 'Grid steps in the bar. Other keys are tokens with their pulse count.' },
};

export function keyDoc(key: string, kind?: MappingKind): string | undefined {
  if (/^\d+x$/.test(key)) return `Plays what follows ${key.slice(0, -1)} times.`;
  if (/^\d+$/.test(key)) return `The music of bar ${key}.`;
  return (kind && BY_KIND[kind]?.[key]) ?? (Object.prototype.hasOwnProperty.call(KEY_DOCS, key) ? KEY_DOCS[key] : undefined);
}

/** Marks core reads in code rather than from a table. */
export const OTHER_MARKS: Record<string, string> = {
  crescendo: 'Gradually louder: "crescendo to forte over 2".',
  diminuendo: 'Gradually softer: "diminuendo over 2".',
  louder: 'One dynamic step up.',
  softer: 'One dynamic step down.',
  'a tempo': 'Back to the tempo the track started at.',
  'octave up': 'Everything after sounds an octave higher.',
  'octave down': 'Everything after sounds an octave lower.',
};

const has = <T,>(table: Record<string, T>, key: string): boolean => Object.prototype.hasOwnProperty.call(table, key);

const gateText = (gate: number) => `gate ${gate}`;

/** One line about an expression mark or technique word, or undefined. */
export function markDoc(word: string): string | undefined {
  const w = word.toLowerCase().trim();
  if (has(DYNAMICS, w)) return `Dynamic: velocity ${DYNAMICS[w]}.`;
  if (has(EXPRESSIONS, w)) {
    const { velocity, gate } = EXPRESSIONS[w];
    return `Character mark: velocity ${velocity}, ${gateText(gate!)}.`;
  }
  if (has(ARTICULATIONS, w)) return `Articulation: ${gateText(ARTICULATIONS[w])}.`;
  if (has(TEMPO_MARKS, w)) return `Tempo mark: ${TEMPO_MARKS[w]} bpm.`;
  if (has(TEMPO_RELATIVE, w)) return `Tempo × ${TEMPO_RELATIVE[w]}, at once.`;
  if (has(TEMPO_GRADUAL, w)) return `Gradual tempo × ${TEMPO_GRADUAL[w]}. Takes "to …" and "over N".`;
  if (has(RUBATO_TERMS, w)) return `Rubato depth ${RUBATO_TERMS[w]}.`;
  if (has(PEDAL_PATTERNS, w)) {
    const p = PEDAL_PATTERNS[w];
    return p ? `Pedalling pattern, every ${p.unit}.` : 'Stops pedalling.';
  }
  if (has(CONTROL_TERMS, w)) {
    const { control, amount } = CONTROL_TERMS[w];
    return `Technique: ${control} at ${Math.round(amount * 100)}% of its range.`;
  }
  return has(OTHER_MARKS, w) ? OTHER_MARKS[w] : undefined;
}

export const PRESET_NAMES: string[] = [
  ...new Set([
    ...Object.keys(VPO_INSTRUMENTS),
    ...Object.keys(SYNTH_PRESETS),
    ...Object.keys(PRESET_PROGRAMS),
    ...Object.keys(VPO_ALIASES),
  ]),
];

export function presetDoc(name: string): string | undefined {
  if (!PRESET_NAMES.includes(name)) return undefined;
  const voice = VPO_ALIASES[name] ?? name;
  const gm = has(PRESET_PROGRAMS, name) ? ` GM program ${PRESET_PROGRAMS[name]}.` : '';
  return (has(VPO_INSTRUMENTS, voice) ? 'Orchestra instrument (synth without the library).' : 'Synth sound.') + gm;
}

const DRUM_WORDS: Record<string, string> = {
  bd: 'kick', sd: 'snare', rim: 'side stick', cp: 'clap', hh: 'closed hi-hat', ph: 'pedal hi-hat', oh: 'open hi-hat',
  ft: 'floor tom', lt: 'low tom', mt: 'mid tom', ht: 'high tom', cy: 'crash', crash2: 'second crash', splash: 'splash',
  china: 'china cymbal', rd: 'ride', rb: 'ride bell', cb: 'cowbell', tamb: 'tambourine', vibraslap: 'vibraslap',
  bongo: 'high bongo', lbongo: 'low bongo', quinto: 'high conga', conga: 'open conga', tumba: 'low conga',
  timbale: 'high timbale', ltimbale: 'low timbale', agogo: 'high agogô', lagogo: 'low agogô', cabasa: 'cabasa',
  maracas: 'maracas', guiro: 'long güiro', sguiro: 'short güiro', clave: 'claves', wb: 'high woodblock',
  lwb: 'low woodblock', cuica: 'open cuíca', mcuica: 'muted cuíca', tri: 'open triangle', mtri: 'muted triangle',
  whistle: 'long whistle', swhistle: 'short whistle', shaker: 'shaker', sleigh: 'sleigh bells', belltree: 'bell tree',
};

/** The drum tokens a completion offers: the short names, not their longhand aliases. */
export const DRUM_TOKENS: string[] = Object.keys(DRUM_WORDS).filter((t) => has(DRUMS, t));

export function drumDoc(token: string): string | undefined {
  const name = token.toLowerCase();
  if (!has(DRUMS, name)) return undefined;
  const { note } = DRUMS[name];
  const word = DRUM_WORDS[name] ?? DRUM_WORDS[DRUM_TOKENS.find((t) => DRUMS[t].note === note) ?? ''];
  return `Drum: ${word}, GM key ${note}.`;
}

const NOTES = ['c', 'c#', 'db', 'd', 'd#', 'eb', 'e', 'f', 'f#', 'gb', 'g', 'g#', 'ab', 'a', 'a#', 'bb', 'b'];

export function scaleNames(modes: string[]): string[] {
  return modes.flatMap((mode) => NOTES.map((root) => `${root} ${mode}`));
}

export function scaleDoc(text: string): string | undefined {
  try {
    const { intervals } = parseScale(text);
    return `Scale, in semitones from the root: ${intervals.join(' ')}.`;
  } catch {
    return undefined;
  }
}

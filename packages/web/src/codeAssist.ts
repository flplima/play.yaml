/**
 * codeAssist.ts: the Code tab's completions and hover docs. Both ask
 * codeContext.ts where a position is, then answer from core's tables.
 */
import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import {
  ARP_MODES, ARTICULATIONS, CONTROL_TERMS, DEFAULT_CONTROLS, DIRECTIVE_PROPS, DYNAMICS, EXPRESSIONS,
  GENERATOR_KEYS, GENERATOR_PARAMS, KITS, METRONOME_MARKS, PEDAL_PATTERNS, ROOT_KEYS, RUBATO_TERMS, SCALES,
  SECTION_KEYS, SECTION_TRACK_KEYS, TEMPO_GRADUAL, TEMPO_MARKS, TEMPO_RELATIVE, TRACK_KEYS, isDirectiveString,
  isMeasureToken,
} from '@play.yaml/core';
import { cursorAt, isKitAt, mappingKind, outline } from './codeContext';
import type { Cursor, MappingKind } from './codeContext';
import {
  DRUM_TOKENS, OTHER_MARKS, PRESET_NAMES, drumDoc, keyDoc, markDoc, presetDoc, scaleDoc, scaleNames,
} from './codeDocs';

// ── what each place takes ──────────────────────────────────────────────

const CONTROL_NAMES = [
  ...new Set([...Object.keys(DEFAULT_CONTROLS), 'expression', ...Object.values(CONTROL_TERMS).map((t) => t.control)]),
];

function keysFor(kind: MappingKind, text: string): string[] {
  switch (kind) {
    case 'root':
      return [...TRACK_KEYS, ...ROOT_KEYS];
    case 'track':
      return [...TRACK_KEYS];
    case 'section':
      // Its own keys, and the instruments declared under `tracks:`.
      return [...SECTION_KEYS, ...outline(text).filter((e) => e.path.join('.') === 'tracks').map((e) => e.key)];
    case 'sectionTrack':
      return [...SECTION_TRACK_KEYS];
    case 'directive':
      return ['set', ...DIRECTIVE_PROPS, ...GENERATOR_KEYS, 'alternate', '2x'];
    case 'spread':
    case 'arp':
    case 'walk':
      return GENERATOR_PARAMS[kind];
    case 'controls':
      return CONTROL_NAMES;
    case 'control':
      return ['cc', 'range', 'min', 'max'];
    case 'humanize':
      return ['time', 'velocity'];
    case 'release':
      return ['over', 'to', 'gap'];
    case 'names':
      return [];
  }
}

/** Keys whose value goes on the lines below. */
const OPENS_BLOCK = new Set(['tracks', 'sections', 'controls', 'play', 'spread', 'arp', 'walk', 'alternate', '2x']);

const MARK_WORDS = [
  ...new Set(
    [DYNAMICS, EXPRESSIONS, ARTICULATIONS, TEMPO_MARKS, TEMPO_RELATIVE, TEMPO_GRADUAL, RUBATO_TERMS, PEDAL_PATTERNS,
      CONTROL_TERMS, OTHER_MARKS].flatMap((table) => Object.keys(table)),
  ),
];

const SCALE_NAMES = scaleNames(Object.keys(SCALES));

const option = (type: string, doc: (label: string) => string | undefined) => (label: string): Completion => ({
  label,
  type,
  info: doc(label),
});

const marks = (words: string[]) => words.map(option('keyword', markDoc));
const scales = () =>
  SCALE_NAMES.map((label): Completion => ({ label, type: 'constant', boost: / (major|minor)$/.test(label) ? 1 : 0 }));
const plain = (words: readonly string[]) => words.map((label): Completion => ({ label, type: 'constant' }));

function valuesFor(key: string, kind: MappingKind | undefined): Completion[] | null {
  switch (key) {
    case 'preset':
      return PRESET_NAMES.map(option('class', presetDoc));
    case 'scale':
    case 'key':
      return scales();
    case 'dynamic':
      return marks([...Object.keys(DYNAMICS), ...Object.keys(EXPRESSIONS)]);
    case 'articulation':
      return marks([...Object.keys(ARTICULATIONS), ...Object.keys(EXPRESSIONS)]);
    case 'set':
      return [...marks(MARK_WORDS), ...scales()];
    case 'pedal':
      return null; // a mapping in props; the words go in set:
    case 'kit':
      return plain(KITS);
    case 'loop':
      return kind === 'section' ? plain(['true', 'false']) : null;
    case 'metronome marks':
      return plain(METRONOME_MARKS);
    case 'mode':
      return kind === 'arp' ? plain(ARP_MODES) : null;
    case 'measure':
      return plain(['4/4', '3/4', '2/4', '6/8', '9/8', '12/8', '5/4', '7/8']);
    default:
      return null;
  }
}

// ── completion ─────────────────────────────────────────────────────────

/** Is the position writing music: a bar of a `play:`, quoted or not? */
function inMusic(c: Cursor): boolean {
  if (!c.path.includes('play') && c.key !== 'play') return false;
  if (c.block) return c.path[c.path.length - 1] === 'play';
  if (c.key !== undefined) return c.key === 'play' || /^\d+x?$/.test(c.key);
  const last = c.path[c.path.length - 1];
  return last === '-' || last === 'play';
}

const WORD = /[A-Za-zÀ-ÿ]*$/;

/** Words offered inside a bar: drums on a kit track, marks where a mark is being written. */
function musicOptions(doc: string, c: Cursor, explicit: boolean): { typed: string; options: Completion[] } | null {
  const bar = c.text.replace(/^["']/, '');
  // Inside `||…||` a set clause, inside `==…==` a scale.
  const fences = bar.split('||');
  if (fences.length % 2 === 0) {
    const typed = fences[fences.length - 1].split(',').pop()!.trimStart();
    return { typed, options: [...marks(MARK_WORDS), ...scales()] };
  }
  const equals = bar.split('==');
  if (equals.length % 2 === 0) return { typed: equals[equals.length - 1], options: scales() };

  const word = WORD.exec(bar)![0];
  const path = c.key === undefined ? c.path : [...c.path, c.key];
  if (isKitAt(doc, path) && (word || explicit)) {
    return { typed: word, options: DRUM_TOKENS.map(option('constant', drumDoc)) };
  }
  // A mark is a whole line of words. Notes are letters too, so wait for three.
  const clause = bar.split(',').pop()!.trimStart();
  if (!/^[A-Za-zÀ-ÿ ]*$/.test(clause)) return null;
  const words = clause.split(/\s+/).filter(Boolean);
  const music = words.length > 1 && words.every(isMeasureToken);
  if (music || (!explicit && clause.length < 3)) return null;
  return { typed: clause, options: marks(MARK_WORDS) };
}

export function completeScore(context: CompletionContext): CompletionResult | null {
  const doc = context.state.doc.toString();
  const c = cursorAt(doc, context.pos);
  if (!c) return null;
  const done = (typed: string, options: Completion[]): CompletionResult | null => {
    // A word typed in full needs no popup: Enter should break the line.
    const matches = options.filter((o) => o.label.startsWith(typed));
    if (!context.explicit && matches.length === 1 && matches[0].label === typed) return null;
    return options.length ? { from: context.pos - typed.length, options } : null;
  };

  if (inMusic(c)) {
    const music = musicOptions(doc, c, context.explicit);
    // `- se` may also be the start of a directive: `- set:`.
    const item = !c.block && c.key === undefined && c.path[c.path.length - 1] === '-' && /^[a-z]*$/.test(c.text);
    if (item && (c.text || context.explicit)) {
      const keys = keyOptions('directive', doc, context, c);
      const offered = c.text.length >= 3 || context.explicit ? (music?.options ?? []) : [];
      return done(c.text, [...keys, ...offered]);
    }
    return music && done(music.typed, music.options);
  }
  if (c.block) return null;

  if (c.key !== undefined) {
    const options = valuesFor(c.key, mappingKind(c.path));
    if (!options) return null;
    let typed = c.text.replace(/^["']/, '');
    if (c.key === 'set') typed = typed.split(',').pop()!.trimStart();
    // Only just after the colon or a comma, or while a word is being typed.
    if (!typed && !context.explicit && !/[:,[]\s+["']?$/.test(doc.slice(Math.max(0, context.pos - 4), context.pos))) {
      return null;
    }
    return done(typed, options);
  }

  const kind = mappingKind(c.path);
  if (!kind || !/^[A-Za-z0-9 ]*$/.test(c.text) || (!c.text && !context.explicit)) return null;
  return done(c.text, keyOptions(kind, doc, context, c));
}

function keyOptions(kind: MappingKind, doc: string, context: CompletionContext, c: Cursor): Completion[] {
  const here = c.path.join('\n');
  const written = new Set(
    kind === 'directive' ? [] : outline(doc).filter((e) => e.path.join('\n') === here).map((e) => e.key),
  );
  // A key that already has its colon keeps it.
  const colon = /^[\w ]*:/.test(doc.slice(context.pos, context.pos + 40).split('\n')[0]);
  return keysFor(kind, doc)
    .filter((key) => !written.has(key) || key === c.text)
    .map((label) => ({
      label,
      type: 'property',
      info: keyDoc(label, kind),
      apply: colon ? label : OPENS_BLOCK.has(label) ? `${label}:` : `${label}: `,
    }));
}

// ── hover ──────────────────────────────────────────────────────────────

export interface Hover {
  from: number;
  to: number;
  title: string;
  body: string;
}

/** The pieces of a line: what sits between quotes, commas, brackets, colons and fences. */
function pieces(line: string): { from: number; to: number; text: string }[] {
  const out: { from: number; to: number; text: string }[] = [];
  for (const m of line.matchAll(/(?:(?!\|\||==)[^"',:[\]{}|])+/g)) {
    const text = m[0].replace(/^\s*(-\s+)*/, '').trimEnd();
    if (!text) continue;
    const from = m.index! + m[0].lastIndexOf(text);
    out.push({ from, to: from + text.length, text });
  }
  return out;
}

/** The longest known mark inside `text` that covers `at`: "molto vibrato", or "forte" in "crescendo to forte". */
function markAround(text: string, at: number): { from: number; to: number; word: string; body: string } | undefined {
  const words = [...text.matchAll(/[^\s]+/g)].map((m) => ({ from: m.index!, to: m.index! + m[0].length }));
  for (let size = Math.min(4, words.length); size > 0; size--) {
    for (let i = 0; i + size <= words.length; i++) {
      const { from } = words[i];
      const { to } = words[i + size - 1];
      if (at < from || at > to) continue;
      const word = text.slice(from, to).replace(/\.$/, '');
      const body = markDoc(word.replace(/ù/g, 'u').replace(/é/g, 'e'));
      if (body) return { from, to, word, body };
    }
  }
  return undefined;
}

export function hoverScore(doc: string, pos: number): Hover | null {
  const start = doc.lastIndexOf('\n', pos - 1) + 1;
  const end = doc.indexOf('\n', pos);
  const line = doc.slice(start, end < 0 ? doc.length : end);
  const at = pos - start;
  const piece = pieces(line).find((p) => at >= p.from && at <= p.to);
  if (!piece) return null;
  const c = cursorAt(doc, start + piece.to);
  if (!c) return null;
  const found = (title: string, body: string | undefined, from = piece.from, to = piece.to): Hover | null =>
    body ? { from: start + from, to: start + to, title, body } : null;

  // A key: the piece is followed by its colon.
  if (!c.block && /^["']?:(\s|$)/.test(line.slice(piece.to))) {
    const key = cursorAt(doc, start + piece.to + line.slice(piece.to).indexOf(':') + 1);
    if (key?.key !== piece.text) return null;
    const kind = mappingKind(key.path);
    // Names of tracks, sections and controls are the writer's own.
    if (kind === 'names') return null;
    return found(piece.text, keyDoc(piece.text, kind));
  }

  const mark = () => {
    const m = markAround(piece.text, at - piece.from);
    return m ? found(m.word, m.body, piece.from + m.from, piece.from + m.to) : null;
  };
  if (inMusic(c)) {
    const fenced = line.slice(0, piece.from).split('||').length % 2 === 0;
    if (line.slice(0, piece.from).endsWith('==')) return found(piece.text, scaleDoc(piece.text));
    if (fenced || isDirectiveString(piece.text)) return mark() ?? found(piece.text, scaleDoc(piece.text));
    const token = [...piece.text.matchAll(/[A-Za-z0-9]+/g)].find(
      (m) => at - piece.from >= m.index! && at - piece.from <= m.index! + m[0].length,
    );
    const path = c.key === undefined ? c.path : [...c.path, c.key];
    if (!token || !/[a-z]/i.test(token[0]) || !isKitAt(doc, path)) return null;
    const from = piece.from + token.index!;
    return found(token[0], drumDoc(token[0]), from, from + token[0].length);
  }
  switch (c.key) {
    case 'preset':
      return found(piece.text, presetDoc(piece.text.toLowerCase()));
    case 'scale':
    case 'key':
      return found(piece.text, scaleDoc(piece.text));
    case 'set':
      return mark() ?? found(piece.text, scaleDoc(piece.text));
    case 'dynamic':
    case 'articulation':
      return mark();
    default:
      return null;
  }
}

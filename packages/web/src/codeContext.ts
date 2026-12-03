/**
 * codeContext.ts: where in the score a position of the text is, for the Code
 * tab's completions and hover docs.
 *
 * It reads indentation, dashes and `{ }` line by line rather than parsing the
 * document: while somebody types, the text usually does not parse.
 */
import { commentStart } from '@play.yaml/core';

/** One `key:` of the text, with the keys above it. A list item is `-`. */
export interface Entry {
  path: string[];
  key: string;
  /** What is written after the colon on the same line. */
  value: string;
}

export interface Cursor {
  /** The keys of the containers the position writes into, from the root. */
  path: string[];
  /** Set when the position is in the value of this key. */
  key?: string;
  /** Inside a `|` block (of the last key in `path`). */
  block: boolean;
  /** What is written of the key, value or item, up to the position. Quotes included. */
  text: string;
}

interface Frame {
  indent: number;
  seg: string;
}

const KEY = /^("[^"]*"|'[^']*'|[^\s:"'[{#&*|>-][^:#"'[{]*?|-?\d+):(\s+|$)(.*)$/;
const BLOCK = /^(&\S+\s+)?[|>][+-]?\d?\s*(#.*)?$/;

const unquote = (s: string) => s.replace(/^(["'])(.*)\1$/, '$2');

function popTo(stack: Frame[], indent: number, keepDash = false): void {
  while (stack.length) {
    const top = stack[stack.length - 1];
    // A list may sit at its key's own indent (`play:` then `- c` under it).
    if (top.indent > indent || (top.indent === indent && !(keepDash && top.seg !== '-'))) stack.pop();
    else break;
  }
}

/** Walk one line: push its dashes, return where its content starts. */
function dashes(line: string, stack: Frame[]): { col: number; rest: string } {
  let col = line.length - line.trimStart().length;
  let rest = line.slice(col);
  while (rest === '-' || rest.startsWith('- ')) {
    popTo(stack, col, true);
    stack.push({ indent: col, seg: '-' });
    const skip = rest.length - rest.slice(1).trimStart().length;
    col += rest.length > 1 ? skip : 2;
    rest = rest.slice(skip);
  }
  return { col, rest };
}

/** Where an unfinished `{ }` / `[ ]` value stands at its end. */
function inFlow(value: string, path: string[]): { path: string[]; key?: string; text: string; entries: Entry[] } {
  const open: { map: boolean; key?: string; path: string[] }[] = [];
  const entries: Entry[] = [];
  let quote = '';
  let start = 0; // where the current segment begins
  let colon = -1;
  const close = (end: number) => {
    const frame = open[open.length - 1];
    if (frame?.map && colon >= 0) {
      entries.push({ path: frame.path, key: unquote(value.slice(start, colon).trim()), value: value.slice(colon + 1, end).trim() });
    }
  };
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (quote) {
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '{' || ch === '[') {
      const parent = open[open.length - 1];
      let at = parent ? parent.path : path;
      let key: string | undefined;
      if (parent?.map && colon >= 0) {
        key = unquote(value.slice(start, colon).trim());
        at = [...at, key];
      } else if (parent && !parent.map) at = [...at, '-'];
      open.push({ map: ch === '{', path: at, key: ch === '[' ? key : undefined });
      start = i + 1;
      colon = -1;
    } else if (ch === '}' || ch === ']') {
      close(i);
      open.pop();
      start = i + 1;
      colon = -1;
    } else if (ch === ',') {
      close(i);
      start = i + 1;
      colon = -1;
    } else if (ch === ':' && colon < 0 && open[open.length - 1]?.map) colon = i;
  }
  close(value.length);
  const frame = open[open.length - 1];
  const tail = value.slice(start).trimStart();
  if (!frame) return { path, text: tail, entries };
  if (!frame.map) {
    // A list that is a key's value (`set: [legato, `): still that key's value.
    return frame.key !== undefined
      ? { path: frame.path.slice(0, -1), key: frame.key, text: tail, entries }
      : { path: [...frame.path, '-'], text: tail, entries };
  }
  if (colon < 0) return { path: frame.path, text: tail, entries };
  return { path: frame.path, key: unquote(value.slice(start, colon).trim()), text: value.slice(colon + 1).trimStart(), entries };
}

interface Scan {
  stack: Frame[];
  /** The indent of the key whose `|` block the next line may be in. */
  block: number | null;
}

/** Read one whole line into the scan, collecting its keys. */
function readLine(line: string, scan: Scan, entries: Entry[]): void {
  const indent = line.length - line.trimStart().length;
  if (scan.block !== null) {
    if (!line.trim() || indent > scan.block) return;
    scan.block = null;
  }
  const bare = line.trim();
  if (!bare || bare.startsWith('#')) return;
  const { col, rest } = dashes(line, scan.stack);
  const m = KEY.exec(rest);
  if (!m) {
    // `- {a: 1}`: a flow mapping as a list item.
    if (rest.startsWith('{')) entries.push(...inFlow(rest, scan.stack.map((f) => f.seg)).entries);
    return;
  }
  popTo(scan.stack, col);
  const key = unquote(m[1].trim());
  const hash = commentStart(m[3]);
  const value = (hash < 0 ? m[3] : m[3].slice(0, hash)).trim();
  const path = scan.stack.map((f) => f.seg);
  entries.push({ path, key, value });
  scan.stack.push({ indent: col, seg: key });
  if (BLOCK.test(m[3])) scan.block = col;
  else if (value.startsWith('{') || value.startsWith('[')) entries.push(...inFlow(value, [...path, key]).entries);
}

/** Every key of the text. */
export function outline(text: string): Entry[] {
  const scan: Scan = { stack: [], block: null };
  const entries: Entry[] = [];
  for (const line of text.split('\n')) readLine(line, scan, entries);
  return entries;
}

/** What is being written at `pos`; null inside a comment. */
export function cursorAt(text: string, pos: number): Cursor | null {
  const lines = text.slice(0, pos).split('\n');
  const line = lines.pop()!;
  const scan: Scan = { stack: [], block: null };
  const ignored: Entry[] = [];
  for (const l of lines) readLine(l, scan, ignored);
  if (commentStart(line) >= 0) return null;
  const indent = line.length - line.trimStart().length;
  if (scan.block !== null && (!line.trim() || indent > scan.block)) {
    return { path: scan.stack.map((f) => f.seg), block: true, text: line.trimStart() };
  }
  const { stack } = scan;
  const { col, rest } = dashes(line, stack);
  const m = KEY.exec(rest);
  if (!m) {
    popTo(stack, col, stack[stack.length - 1]?.seg === '-' && stack[stack.length - 1]?.indent < col);
    const path = stack.map((f) => f.seg);
    if (rest.startsWith('{') || rest.startsWith('[')) {
      const flow = inFlow(rest, path);
      return { path: flow.path, key: flow.key, block: false, text: flow.text };
    }
    return { path, block: false, text: rest };
  }
  popTo(stack, col);
  const path = stack.map((f) => f.seg);
  const key = unquote(m[1].trim());
  const value = m[3];
  if (value.startsWith('{') || value.startsWith('[')) {
    const flow = inFlow(value, [...path, key]);
    // A list straight under the key is that key's value.
    const own = flow.key === undefined && value.startsWith('[') && flow.path.length === path.length + 2;
    return own ? { path, key, block: false, text: flow.text } : { path: flow.path, key: flow.key, block: false, text: flow.text };
  }
  return { path, key, block: false, text: value };
}

export type MappingKind =
  | 'root' | 'track' | 'names' | 'section' | 'sectionTrack' | 'directive'
  | 'spread' | 'arp' | 'walk' | 'controls' | 'control' | 'humanize' | 'release';

/** What kind of mapping the container at `path` is; undefined for one the format does not name. */
export function mappingKind(path: string[]): MappingKind | undefined {
  const last = path[path.length - 1];
  if (last === 'spread' || last === 'arp' || last === 'walk') return path.includes('play') ? last : undefined;
  if (path.includes('play')) return last === '-' ? 'directive' : undefined;
  if (!path.length) return 'root';
  // Walk the tree from the root: a track may be named like any key.
  let kind: MappingKind = 'root';
  for (let i = 0; i < path.length; i++) {
    const seg = path[i];
    if ((kind === 'root' || kind === 'track') && seg === 'tracks') {
      kind = 'names';
      if (i + 1 === path.length) return 'names';
      i++;
      kind = 'track';
    } else if (kind === 'root' && seg === 'sections') {
      if (path.length === i + 1) return 'names';
      if (path.length === i + 2) return 'section';
      return path.length === i + 3 ? 'sectionTrack' : undefined;
    } else if ((kind === 'root' || kind === 'track') && i === path.length - 1) {
      return seg === 'controls' || seg === 'humanize' || seg === 'release' ? seg : undefined;
    } else if ((kind === 'root' || kind === 'track') && seg === 'controls' && i === path.length - 2) {
      return 'control';
    } else return undefined;
  }
  return kind;
}

/** Is the track that `path` is inside a drum track? `kit:` is inherited, and sections take it from `tracks:`. */
export function isKitAt(text: string, path: string[]): boolean {
  const play = path.indexOf('play');
  const track = play < 0 ? path : path.slice(0, play);
  const own = [track];
  if (track[0] === 'sections' && track[2] !== undefined) own.push(['tracks', track[2]]);
  return outline(text).some(
    (e) => e.key === 'kit' && own.some((t) => e.path.length <= t.length && e.path.every((seg, i) => seg === t[i])),
  );
}

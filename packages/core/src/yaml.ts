'use strict';

/**
 * yaml.ts — a tiny, zero-dependency YAML subset in TypeScript.
 *
 * `parseYaml` returns plain values. `parseYamlWithSource` returns the same
 * values plus a `YamlSource`: where every key and value is written, so an
 * editor can underline an error or jump to a bar.
 */

/** A point in the source text. `offset` is 0-based (UTF-16 units); `line` and `column` are 1-based. */
export interface SourcePosition {
  offset: number;
  line: number;
  column: number;
}

/** A span of source text: `text.slice(start.offset, end.offset)`. */
export interface SourceRange {
  start: SourcePosition;
  end: SourcePosition;
}

/** Keys from the document root down to a value: `['tracks', 'piano', 'play', 3]`. */
export type SourcePath = readonly (string | number)[];

/** A YAML syntax error, with where it happened. The message is the parser's own. */
export class YamlError extends Error {
  range: SourceRange;
  constructor(message: string, range: SourceRange) {
    super(message);
    this.range = range;
  }
}

interface Entry {
  key?: SourceRange;
  value?: SourceRange;
}

/**
 * Where each key and value of a parsed document is written. Lookups go by
 * container (a mapping or list from the parsed document) and key, or by path
 * from the root.
 *
 * Aliases: a value written as `*name` has the range of the `*name` text. When
 * the anchored value is a flow mapping or list, the alias returns the very
 * same object, so anything *inside* it answers with the ranges where the
 * anchor wrote it. Ranges of an anchored value leave out the `&name`.
 *
 * Block scalars (`key: |`): the value's range runs from the first character
 * of the block's first line to the end of its last line.
 */
export class YamlSource {
  constructor(
    /** The text that was parsed. */
    readonly text: string,
    /** The parsed document, the same value `parseYaml` returns. */
    readonly doc: unknown,
    private readonly entries: WeakMap<object, Map<string, Entry>>,
    private readonly rootRange: SourceRange | undefined,
  ) {}

  /** Where `key` (a mapping key, or a list index) of `container` is written as a key. Undefined for list items. */
  keyIn(container: unknown, key: string | number): SourceRange | undefined {
    return this.entry(container, key)?.key;
  }

  /** Where the value at `key` of `container` is written. Undefined for an empty value (`key:` alone). */
  valueIn(container: unknown, key: string | number): SourceRange | undefined {
    return this.entry(container, key)?.value;
  }

  /** The key at the end of `path`. */
  key(path: SourcePath): SourceRange | undefined {
    if (!path.length) return undefined;
    return this.keyIn(this.containerOf(path), path[path.length - 1]);
  }

  /** The value at `path`; `[]` is the whole document. */
  value(path: SourcePath): SourceRange | undefined {
    if (!path.length) return this.rootRange;
    return this.valueIn(this.containerOf(path), path[path.length - 1]);
  }

  /** The range between two offsets of `text`, with lines and columns worked out. */
  range(startOffset: number, endOffset: number): SourceRange {
    return { start: this.position(startOffset), end: this.position(endOffset) };
  }

  private lineStarts: number[] | null = null;

  private position(offset: number): SourcePosition {
    if (!this.lineStarts) {
      this.lineStarts = [0];
      for (let k = 0; k < this.text.length; k++) if (this.text[k] === '\n') this.lineStarts.push(k + 1);
    }
    const starts = this.lineStarts;
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return { offset, line: lo + 1, column: offset - starts[lo] + 1 };
  }

  private containerOf(path: SourcePath): unknown {
    let node: any = this.doc;
    for (let i = 0; i < path.length - 1; i++) {
      if (!node || typeof node !== 'object') return undefined;
      node = node[path[i]];
    }
    return node;
  }

  private entry(container: unknown, key: string | number): Entry | undefined {
    if (!container || typeof container !== 'object') return undefined;
    return this.entries.get(container)?.get(String(key));
  }
}

interface Token {
  indent: number;
  text: string;
  /** Index into the folded lines. */
  line: number;
}

/** Folded block scalar: where its contents sit in the original lines. */
interface Block {
  startLine: number;
  startCol: number;
  endLine: number;
  endCol: number;
}

interface Folded {
  lines: string[];
  /** Original line index of each folded line. */
  origin: number[];
  /** Folded line index → the block scalar folded onto it. */
  blocks: Map<number, Block> | null;
}

/**
 * Fold literal block scalars (`key: |`) into single-line JSON-quoted scalars
 * before tokenizing, so the line-oriented parser below never sees them.
 */
function foldBlockScalars(src: string): Folded {
  const lines = src.split(/\r?\n/);
  const out: string[] = [];
  const origin: number[] = [];
  let blocks: Map<number, Block> | null = null;
  let i = 0;
  while (i < lines.length) {
    const m = /^(\s*)([^:#'"]+):\s*\|[+-]?\s*$/.exec(lines[i]);
    if (!m) {
      out.push(lines[i]);
      origin.push(i);
      i++;
      continue;
    }
    const keyIndent = m[1].length;
    const block: string[] = [];
    let blockIndent = -1;
    let first = -1;
    let last = -1;
    let j = i + 1;
    while (j < lines.length) {
      const line = lines[j];
      if (line.trim() === '') {
        block.push('');
        j++;
        continue;
      }
      const indent = line.length - line.replace(/^\s+/, '').length;
      if (indent <= keyIndent) break;
      if (blockIndent === -1) blockIndent = indent;
      if (first === -1) first = j;
      last = j;
      block.push(line.slice(blockIndent));
      j++;
    }
    while (block.length && block[block.length - 1] === '') block.pop();
    (blocks ??= new Map()).set(out.length, first === -1
      ? { startLine: i, startCol: lines[i].indexOf('|'), endLine: i, endCol: lines[i].indexOf('|') + 1 }
      : { startLine: first, startCol: blockIndent, endLine: last, endCol: lines[last].length });
    out.push(`${m[1]}${m[2]}: ${JSON.stringify(block.join('\n'))}`);
    origin.push(i);
    i = j;
  }
  return { lines: out, origin, blocks };
}

/** Split into significant lines: { indent, text } with comments/blank removed. */
function tokenize(lines: string[]): Token[] {
  const out: Token[] = [];
  for (let line = 0; line < lines.length; line++) {
    const raw = lines[line];
    let inS = false;
    let inD = false;
    let s = '';
    for (let k = 0; k < raw.length; k++) {
      const c = raw[k];
      if (inS) {
        s += c;
        if (c === "'") inS = false;
        continue;
      }
      if (inD) {
        s += c;
        if (c === '"' && raw[k - 1] !== '\\') inD = false;
        continue;
      }
      if (c === "'") {
        inS = true;
        s += c;
        continue;
      }
      if (c === '"') {
        inD = true;
        s += c;
        continue;
      }
      if (c === '#' && (k === 0 || /\s/.test(raw[k - 1]))) break; // comment
      s += c;
    }
    const trimmedRight = s.replace(/\s+$/, '');
    if (trimmedRight.trim() === '') continue;
    const indent = trimmedRight.length - trimmedRight.replace(/^\s+/, '').length;
    out.push({ indent, text: trimmedRight.slice(indent), line });
  }
  return out;
}

function isSeqLine(text: string): boolean {
  return text[0] === '-' && (text.length === 1 || text[1] === ' ');
}

function isKeyLine(text: string): boolean {
  if (text[0] === '"' || text[0] === "'") return false;
  return /^[^:'"]+:(\s|$)/.test(text);
}

function splitKey(text: string): { key: string; rest: string } {
  const m = /^([^:]+):(?:\s+([\s\S]*))?$/.exec(text);
  if (!m) return { key: text.trim(), rest: '' };
  return { key: m[1].trim(), rest: m[2] != null ? m[2].trim() : '' };
}

/** Split "a: 1, b: 2" on commas that sit outside brackets/quotes; each part trimmed, with where it starts. */
function splitFlow(body: string): { text: string; at: number }[] {
  const out: { text: string; at: number }[] = [];
  let depth = 0;
  let quote = '';
  let current = '';
  let from = 0;
  const flush = (end: number) => {
    const text = current.trim();
    if (text) out.push({ text, at: from + (current.length - current.trimStart().length) });
    current = '';
    from = end + 1;
  };
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quote) {
      current += ch;
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    if (ch === '{' || ch === '[') depth++;
    else if (ch === '}' || ch === ']') depth--;
    if (ch === ',' && depth === 0) flush(i);
    else current += ch;
  }
  flush(body.length);
  return out;
}

/** Turns a folded-line column span into a range, and remembers what was read. */
interface Where {
  /** Range of `len` characters at column `col` of folded line `line`. */
  span(line: number, col: number, len: number): SourceRange;
  /** Set only when building a source table. */
  record?: (container: object, key: string | number, keyRange: SourceRange | undefined, value: SourceRange | undefined) => void;
}

function parseScalar(s: string, where: Where, line: number, col: number): any {
  if (s === '' || s === '~' || s === 'null') return null;
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (s[0] === '"' && s[s.length - 1] === '"') {
    try {
      return JSON.parse(s);
    } catch (error) {
      throw new YamlError(error instanceof Error ? error.message : String(error), where.span(line, col, s.length));
    }
  }
  if (s[0] === "'" && s[s.length - 1] === "'") return s.slice(1, -1).replace(/''/g, "'");
  if (/^-?\d+$/.test(s)) return parseInt(s, 10);
  if (/^-?\d*\.\d+$/.test(s)) return parseFloat(s);
  // Inline flow mapping — only when it actually holds "key: value" pairs, so
  // an unquoted measure like {1 2 3 4} stays the string it looks like.
  if (s[0] === '{' && s[s.length - 1] === '}') {
    const entries = splitFlow(s.slice(1, -1));
    const isPair = (e: string) => /^[^:]+:\s*\S/.test(e);
    const pairs = entries.filter((e) => isPair(e.text));
    if (pairs.length && pairs.length < entries.length) {
      // `{ preset: choir, set: legato, cantabile }`: the comma ends "set:"
      // early and leaves "cantabile" with no key. Read as a string, the
      // whole mapping would vanish without a word.
      const loose = entries.find((e) => !isPair(e.text))!;
      throw new YamlError(
        `"${s}" mixes "key: value" pairs with "${loose.text}", which has no key. ` +
          `A list value needs brackets: set: [legato, cantabile].`,
        where.span(line, col + 1 + loose.at, loose.text.length),
      );
    }
    if (entries.length && pairs.length === entries.length) {
      const map: Record<string, any> = {};
      for (const { text: entry, at } of entries) {
        const idx = entry.indexOf(':');
        const key = entry.slice(0, idx).trim().replace(/^["']|["']$/g, '');
        const rest = entry.slice(idx + 1);
        const value = rest.trim();
        const valueCol = col + 1 + at + idx + 1 + (rest.length - rest.trimStart().length);
        map[key] = parseScalar(value, where, line, valueCol);
        where.record?.(map, key,
          where.span(line, col + 1 + at, entry.slice(0, idx).trimEnd().length),
          where.span(line, valueCol, value.length));
      }
      return map;
    }
  }
  if (s[0] === '[' && s[s.length - 1] === ']') {
    const arr: any[] = [];
    for (const { text, at } of splitFlow(s.slice(1, -1))) {
      arr.push(parseScalar(text, where, line, col + 1 + at));
      where.record?.(arr, arr.length - 1, undefined, where.span(line, col + 1 + at, text.length));
    }
    return arr;
  }
  return s;
}

function parse(src: string, withSource: boolean): { doc: any; source?: YamlSource } {
  const folded = foldBlockScalars(src);
  const toks = tokenize(folded.lines);
  let pos = 0;

  let lineStarts: number[] | null = null;
  const at = (originalLine: number, col: number): SourcePosition => {
    if (!lineStarts) {
      lineStarts = [0];
      for (let k = 0; k < src.length; k++) if (src[k] === '\n') lineStarts.push(k + 1);
    }
    return { offset: lineStarts[originalLine] + col, line: originalLine + 1, column: col + 1 };
  };
  const span = (line: number, col: number, len: number): SourceRange => {
    const block = folded.blocks?.get(line);
    // The folded value of a block scalar is the only text on its line that
    // isn't in the original; everything before it (indent, key) is.
    if (block && col > folded.lines[line].indexOf(':')) {
      return { start: at(block.startLine, block.startCol), end: at(block.endLine, block.endCol) };
    }
    const original = folded.origin[line];
    return { start: at(original, col), end: at(original, col + len) };
  };

  const entries = new WeakMap<object, Map<string, Entry>>();
  /** End of the last key or value read: where a nested node ends. */
  let lastEnd: SourcePosition | undefined;
  const where: Where = { span };
  if (withSource) {
    where.record = (container, key, keyRange, value) => {
      let map = entries.get(container);
      if (!map) entries.set(container, (map = new Map()));
      map.set(String(key), { key: keyRange, value });
      const end = value ?? keyRange;
      if (end && (!lastEnd || end.end.offset > lastEnd.offset)) lastEnd = end.end;
    };
  }
  const startOf = (t: Token) => (withSource ? at(folded.origin[t.line], t.indent) : undefined);
  const rangeFrom = (start: SourcePosition | undefined): SourceRange | undefined =>
    start && lastEnd && lastEnd.offset >= start.offset ? { start, end: lastEnd } : undefined;

  // `&name` anchors a value, `*name` repeats it — the YAML-native way to
  // write a musical repeat once and play it again.
  const anchors: Record<string, any> = {};

  /** Read a value written at `col` of folded line `line`; returns it with its range. */
  function parseValue(text: string, line: number, col: number): { value: any; range?: SourceRange } {
    const anchor = /^&([\w-]+)\s+([\s\S]+)$/.exec(text);
    if (anchor) {
      const written = anchor[2].trim();
      const valueCol = col + text.length - anchor[2].length;
      const value = parseScalar(written, where, line, valueCol);
      anchors[anchor[1]] = value;
      return { value, range: withSource ? span(line, valueCol, written.length) : undefined };
    }
    const alias = /^\*([\w-]+)$/.exec(text);
    if (alias) {
      if (!(alias[1] in anchors)) {
        throw new YamlError(
          `Unknown YAML alias "*${alias[1]}" — no &${alias[1]} anchor before it.`,
          span(line, col, text.length),
        );
      }
      return { value: anchors[alias[1]], range: withSource ? span(line, col, text.length) : undefined };
    }
    const value = parseScalar(text, where, line, col);
    return { value, range: withSource ? span(line, col, text.length) : undefined };
  }

  function parseNode(indent: number): any {
    const t = toks[pos];
    if (!t) return null;
    return isSeqLine(t.text) ? parseSeq(indent) : parseMap(indent);
  }

  function parseMap(indent: number): any {
    const map: Record<string, any> = {};
    while (pos < toks.length && toks[pos].indent === indent && !isSeqLine(toks[pos].text)) {
      const t = toks[pos];
      const { key, rest } = splitKey(t.text);
      pos++;
      const keyRange = withSource ? span(t.line, t.indent, key.length) : undefined;
      if (rest !== '') {
        const { value, range } = parseValue(rest, t.line, t.indent + t.text.length - rest.length);
        map[key] = value;
        where.record?.(map, key, keyRange, range);
      } else if (pos < toks.length && toks[pos].indent > indent) {
        const start = startOf(toks[pos]);
        map[key] = parseNode(toks[pos].indent);
        where.record?.(map, key, keyRange, rangeFrom(start));
      } else {
        map[key] = null;
        where.record?.(map, key, keyRange, undefined);
      }
    }
    return map;
  }

  function parseSeq(indent: number): any[] {
    const arr: any[] = [];
    while (pos < toks.length && toks[pos].indent === indent && isSeqLine(toks[pos].text)) {
      const t = toks[pos];
      const after = t.text.slice(1).replace(/^\s*/, '');
      const contentIndent = indent + (t.text.length - after.length);
      if (after === '') {
        pos++;
        if (pos < toks.length && toks[pos].indent > indent) {
          const start = startOf(toks[pos]);
          arr.push(parseNode(toks[pos].indent));
          where.record?.(arr, arr.length - 1, undefined, rangeFrom(start));
        } else {
          arr.push(null);
          where.record?.(arr, arr.length - 1, undefined, undefined);
        }
      } else if (isKeyLine(after)) {
        toks[pos] = { indent: contentIndent, text: after, line: t.line }; // re-anchor the dash line as a map key
        const start = startOf(toks[pos]);
        arr.push(parseMap(contentIndent));
        where.record?.(arr, arr.length - 1, undefined, rangeFrom(start));
      } else {
        const { value, range } = parseValue(after, t.line, contentIndent);
        arr.push(value);
        where.record?.(arr, arr.length - 1, undefined, range);
        pos++;
      }
    }
    return arr;
  }

  const first = toks.length ? toks[0] : undefined;
  const rootStart = first ? startOf(first) : undefined;
  const doc = parseNode(first ? first.indent : 0);
  // The parser stops at a line it can't place. Going on would drop it and all that follows.
  const left = toks[pos];
  if (left) {
    throw new YamlError(
      "This line is indented in a way the score can't place. Check its spaces.",
      span(left.line, left.indent, left.text.length),
    );
  }
  if (!withSource) return { doc };
  return { doc, source: new YamlSource(src, doc, entries, rangeFrom(rootStart)) };
}

export function parseYaml(src: string): any {
  return parse(src, false).doc;
}

/**
 * `parseYaml`, plus where everything is written. `doc` is the same plain
 * value `parseYaml` returns; `source` maps its keys and values back to the text.
 */
export function parseYamlWithSource(src: string): { doc: any; source: YamlSource } {
  const { doc, source } = parse(src, true);
  return { doc, source: source! };
}

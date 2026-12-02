'use strict';

/**
 * edit.ts — change one value in a play.yaml text and leave everything else
 * as it was written: formatting, quoting, comments, blank lines.
 *
 * Every function takes the text and returns edits (`{ from, to, insert }`,
 * offsets into the text) instead of a new text, so an editor can apply them
 * as a transaction and keep its cursor and undo history. `applyEdits` turns
 * them into the new text.
 *
 * Rules:
 * - A string is quoted only when the parser would otherwise misread it; a
 *   quoted value keeps its quotes.
 * - A new key goes after the last single-line sibling and before the
 *   multi-line ones (`play:`) when the mapping is already written that way,
 *   else at the end; it takes the siblings' indent.
 * - `removeKey` deletes the key's own lines (its trailing comment and its
 *   block, if any), never a comment or blank line around it. A mapping left
 *   with no key becomes an empty value (`name:`, which reads as null): this
 *   parser has no block spelling for an empty mapping, and reads `{}` as text.
 * - Anchors and aliases: a path that runs through an alias (`*name`), or
 *   ends at an anchored value (`&name`) that an alias repeats, is refused
 *   with an `EditError`: the change would reach every repeat.
 * - Safety net: unless `verify: false`, the edited text is parsed again and
 *   must give the same document except at the path. Otherwise the function
 *   throws an `EditError` and returns nothing.
 */

import { parseYaml, parseYamlWithSource, SourcePath, SourceRange, YamlSource } from './yaml';

/** A value `setValue` can write. */
export type ScalarValue = string | number | boolean | null;

/** Replace `text.slice(from, to)` with `insert`. Offsets are into the original text. */
export interface TextEdit {
  from: number;
  to: number;
  insert: string;
}

/** An edit that can't be made safely. Nothing is written. */
export class EditError extends Error {}

export interface EditOptions {
  /**
   * Parse the edited text again and check that only `path` changed
   * (default true). Costs one parse of the whole document: about 8 ms for
   * a 100 KB score, against 0.01 ms for the edit itself given `source`.
   *
   * For a drag (60 edits a second), keep the text and its `source` from
   * when the drag began, compute each frame's edit from them with
   * `verify: false`, replace the previous frame's insert with it, and call
   * once more with `verify: true` on release.
   */
  verify?: boolean;
  /** The text already parsed with `parseYamlWithSource`, to save a parse. Must be of the same text. */
  source?: YamlSource;
}

/** Apply non-overlapping edits (offsets into `text`) and return the new text. */
export function applyEdits(text: string, edits: readonly TextEdit[]): string {
  const sorted = [...edits].sort((a, b) => b.from - a.from);
  let out = text;
  for (const e of sorted) out = out.slice(0, e.from) + e.insert + out.slice(e.to);
  return out;
}

/** Where the value at `path` is written; undefined when it isn't (missing, or `key:` with nothing). */
export function getValueRange(src: string, path: SourcePath): SourceRange | undefined {
  return parseYamlWithSource(src).source.value(path);
}

/** What sits under an offset of the text: a key, or a single value. */
export interface ScalarAt {
  /** Keys from the root: list items are numbers, mapping keys strings. */
  path: (string | number)[];
  kind: 'key' | 'value';
  /** The range of the key or value text under the offset. */
  range: SourceRange;
  /** The value at `path` when it is a single value; undefined for a mapping or list. */
  value: ScalarValue | undefined;
}

/**
 * The key or single value written at `offset` (a range's end counts, so a
 * cursor just after `90` finds it). Undefined over whitespace, comments,
 * punctuation and aliases. Inside an anchored value it gives the path where
 * the anchor is written.
 */
export function pathAt(src: string, offset: number, options: { source?: YamlSource } = {}): ScalarAt | undefined {
  const source = sourceFor(src, options.source);
  const seen = new Set<object>();
  const within = (r: SourceRange | undefined) => !!r && r.start.offset <= offset && offset <= r.end.offset;
  const visit = (node: any, path: (string | number)[], flow: boolean): ScalarAt | undefined => {
    if (seen.has(node)) return undefined;
    seen.add(node);
    const keys = Array.isArray(node) ? node.map((_, i) => i) : Object.keys(node);
    for (const key of keys) {
      const child = node[key];
      const here = [...path, key];
      const keyRange = source.keyIn(node, key);
      const valueRange = source.valueIn(node, key);
      const scalar = isContainer(child) ? undefined : (child as ScalarValue);
      if (within(keyRange)) return { path: here, kind: 'key', range: keyRange!, value: scalar };
      if (!within(valueRange)) continue;
      if (!flow && isAliasText(src, valueRange!)) return undefined;
      if (!isContainer(child)) return { path: here, kind: 'value', range: valueRange!, value: scalar };
      const found = visit(child, here, flow || startsFlow(src, valueRange!));
      if (found) return found;
    }
    return undefined;
  };
  return isContainer(source.doc) ? visit(source.doc, [], false) : undefined;
}

/**
 * Write `value` at `path`. An existing key keeps its place, quoting and
 * trailing comment; a missing key is added to its mapping, which must exist
 * (a mapping written `name:` with nothing yet counts). Throws `EditError`
 * when the parent is missing, the value there is a mapping, list or block
 * scalar, or the path runs through an alias.
 */
export function setValue(src: string, path: SourcePath, value: ScalarValue, options: EditOptions = {}): TextEdit[] {
  if (typeof value === 'number' && !Number.isFinite(value)) fail(`${value} is not a number a score can hold`);
  const w = walk(src, path, options);
  const n = path.length;
  const parent = w.containers[n - 1];
  const key = path[n - 1];
  const flow = w.flows[n - 1];
  let edit: TextEdit;
  if (isContainer(parent) && has(parent, key)) edit = replaceEdit(w, path, parent, key, flow, value);
  else if (isMapping(parent)) edit = insertEdit(w, path, parent, String(key), flow, value);
  else if (parent === null && n === 1) edit = insertIntoEmptyDocument(src, String(key), value);
  else if (parent === null && !w.flows[n - 2] && !w.source.valueIn(w.containers[n - 2], path[n - 2])) {
    edit = insertIntoEmptyKey(w, path, String(key), value);
  } else if (Array.isArray(parent)) fail(`${show(path)} does not exist: setValue doesn't add list items`);
  else fail(`${show(path.slice(0, -1))} is not a mapping: can't add "${key}" to it`);
  return finish(w, [edit], path, setIn(w.source.doc, path, 0, value), options);
}

/**
 * Remove the key at the end of `path` with its value (a whole block when the
 * value is one). In a flow mapping, the entry and one comma go. A mapping
 * left empty becomes an empty value (see the rules at the top).
 */
export function removeKey(src: string, path: SourcePath, options: EditOptions = {}): TextEdit[] {
  const w = walk(src, path, options);
  const n = path.length;
  const parent = w.containers[n - 1];
  const key = String(path[n - 1]);
  if (!isMapping(parent) || !has(parent, key)) fail(`${show(path)} is not a key that exists`);
  const { source } = w;
  const keyRange = source.keyIn(parent, key)!;
  const valueRange = source.valueIn(parent, key);
  if (valueRange) guardShared(src, valueRange, w.flows[n - 1], path);
  const keys = orderedKeys(source, parent);
  const i = keys.indexOf(key);
  let edit: TextEdit;
  if (w.flows[n - 1]) {
    if (keys.length === 1) {
      // `name: { key: 1 }` → `name:`
      const whole = source.value(path.slice(0, -1))!;
      let from = whole.start.offset;
      while (from > 0 && (src[from - 1] === ' ' || src[from - 1] === '\t')) from--;
      edit = { from, to: whole.end.offset, insert: '' };
    } else if (i < keys.length - 1) {
      edit = { from: keyRange.start.offset, to: source.keyIn(parent, keys[i + 1])!.start.offset, insert: '' };
    } else {
      const prev = source.valueIn(parent, keys[i - 1])!;
      edit = { from: prev.end.offset, to: (valueRange ?? keyRange).end.offset, insert: '' };
    }
  } else {
    const keyStart = keyRange.start.offset;
    const lineStart = lineStartOf(src, keyStart);
    const lead = src.slice(lineStart, keyStart);
    const newline = newlineAfter(src, (valueRange ?? keyRange).end.offset);
    if (/-/.test(lead)) {
      // The first key of a list item: `- a: 1`. Pull the next key up onto
      // the dash when it is on the very next line; else leave the dash.
      const next = i + 1 < keys.length ? source.keyIn(parent, keys[i + 1])!.start.offset : -1;
      if (next >= 0 && lineStartOf(src, next) === newline + 1) edit = { from: keyStart, to: next, insert: '' };
      else edit = { from: lineStart + lead.trimEnd().length, to: contentEnd(src, newline), insert: '' };
    } else {
      edit = { from: lineStart, to: newline < src.length ? newline + 1 : src.length, insert: '' };
    }
  }
  return finish(w, [edit], path, deleteIn(w.source.doc, path, 0), options);
}

// ---------------------------------------------------------------------------

interface Walked {
  src: string;
  source: YamlSource;
  /** containers[i] holds path[i]; containers[0] is the document. */
  containers: any[];
  /** flows[i]: containers[i] is written in flow style (`{ }` or `[ ]`). */
  flows: boolean[];
}

function fail(message: string): never {
  throw new EditError(message);
}

function show(path: SourcePath): string {
  return path.length ? path.map(String).join('.') : '(the document)';
}

function isContainer(v: unknown): v is Record<string, any> {
  return !!v && typeof v === 'object';
}

function isMapping(v: unknown): v is Record<string, any> {
  return isContainer(v) && !Array.isArray(v);
}

function has(node: any, key: string | number): boolean {
  if (Array.isArray(node)) {
    const i = Number(key);
    return Number.isInteger(i) && i >= 0 && i < node.length;
  }
  return Object.prototype.hasOwnProperty.call(node, String(key));
}

function sourceFor(src: string, given: YamlSource | undefined): YamlSource {
  if (given && given.text !== src) fail('options.source was parsed from a different text');
  return given ?? parseYamlWithSource(src).source;
}

function walk(src: string, path: SourcePath, options: EditOptions): Walked {
  if (!path.length) fail('the path is empty: name the key to edit');
  const source = sourceFor(src, options.source);
  const containers: any[] = [source.doc];
  const flows = [false];
  for (let i = 0; i < path.length - 1; i++) {
    const node = containers[i];
    const key = path[i];
    if (!isContainer(node) || !has(node, key)) fail(`${show(path.slice(0, i + 1))} does not exist`);
    const range = source.valueIn(node, key);
    const child = node[key];
    if (range) guardShared(src, range, flows[i], path.slice(0, i + 1));
    containers.push(child);
    flows.push(flows[i] || (!!range && isContainer(child) && startsFlow(src, range)));
  }
  return { src, source, containers, flows };
}

function startsFlow(src: string, range: SourceRange): boolean {
  const c = src[range.start.offset];
  return c === '{' || c === '[';
}

function isAliasText(src: string, range: SourceRange): boolean {
  return /^\*[\w-]+$/.test(src.slice(range.start.offset, range.end.offset));
}

/** Refuse a value that is an alias, or anchored and repeated by an alias. */
function guardShared(src: string, range: SourceRange, flow: boolean, path: SourcePath): void {
  if (flow) return; // inside `{ }` and `[ ]`, `&` and `*` are plain text
  const text = src.slice(range.start.offset, range.end.offset);
  if (isAliasText(src, range)) {
    fail(`${show(path)} is an alias (${text}) of a value written elsewhere: edit the anchored value, or write this one out`);
  }
  const before = src.slice(lineStartOf(src, range.start.offset), range.start.offset);
  const anchor = /&([\w-]+)\s+$/.exec(before);
  if (anchor && new RegExp(`\\*${anchor[1]}(?![\\w-])`).test(src)) {
    fail(`${show(path)} is anchored (&${anchor[1]}) and repeated by *${anchor[1]}: changing it would change every repeat`);
  }
}

function lineStartOf(src: string, offset: number): number {
  return src.lastIndexOf('\n', offset - 1) + 1;
}

/** Index of the `\n` ending the line that holds `offset`, or `src.length`. */
function newlineAfter(src: string, offset: number): number {
  const i = src.indexOf('\n', offset);
  return i < 0 ? src.length : i;
}

/** End of a line's content: before its `\r\n` or `\n`. */
function contentEnd(src: string, newline: number): number {
  return newline > 0 && src[newline - 1] === '\r' ? newline - 1 : newline;
}

function eolOf(src: string): string {
  return src.includes('\r\n') ? '\r\n' : '\n';
}

/** A mapping's keys in the order they are written. */
function orderedKeys(source: YamlSource, map: Record<string, any>): string[] {
  return Object.keys(map)
    .filter((k) => source.keyIn(map, k))
    .sort((a, b) => source.keyIn(map, a)!.start.offset - source.keyIn(map, b)!.start.offset);
}

type Context = 'block-map' | 'block-seq' | 'flow-map' | 'flow-seq';

/** Does `text`, written as a value in `context` and followed by `after` on its line, read back as `value`? */
function readsBack(text: string, value: ScalarValue, context: Context, after: string): boolean {
  try {
    switch (context) {
      case 'block-map': {
        const d = parseYaml(`k: ${text}${after}\n`);
        return isMapping(d) && Object.keys(d).length === 1 && d.k === value;
      }
      case 'block-seq': {
        const d = parseYaml(`- ${text}${after}\n`);
        return Array.isArray(d) && d.length === 1 && d[0] === value;
      }
      case 'flow-map': {
        const d = parseYaml(`k: { k: ${text} }\n`);
        return isMapping(d?.k) && Object.keys(d.k).length === 1 && d.k.k === value;
      }
      case 'flow-seq': {
        const d = parseYaml(`k: [${text}]\n`);
        return Array.isArray(d?.k) && d.k.length === 1 && d.k[0] === value;
      }
    }
  } catch {
    return false;
  }
}

/** Write `value` the way `previous` (the text it replaces, '' if none) was written, if that reads back. */
function format(value: ScalarValue, previous: string, context: Context, after: string): string {
  let candidates: string[];
  if (typeof value === 'string') {
    const plain = value;
    const double = JSON.stringify(value);
    const single = `'${value.replace(/'/g, "''")}'`;
    if (previous[0] === '"') candidates = [double, single, plain];
    else if (previous[0] === "'") candidates = [single, double, plain];
    else candidates = [plain, double, single];
  } else {
    candidates = [String(value)];
  }
  const text = candidates.find((c) => readsBack(c, value, context, after));
  if (text === undefined) fail(`${JSON.stringify(value)} has no spelling this YAML reader reads back`);
  return text;
}

function keyText(key: string, flow: boolean): string {
  try {
    const d = parseYaml(flow ? `k: { ${key}: 1 }\n` : `${key}: 1\n`);
    const map = flow ? d?.k : d;
    if (isMapping(map) && Object.keys(map).length === 1 && map[key] === 1) return key;
  } catch {
    // fall through
  }
  return fail(`the key "${key}" can't be written in this YAML`);
}

function replaceEdit(w: Walked, path: SourcePath, parent: any, key: string | number, flow: boolean, value: ScalarValue): TextEdit {
  const { src, source } = w;
  const current = parent[key];
  if (isContainer(current)) {
    fail(`${show(path)} holds a ${Array.isArray(current) ? 'list' : 'mapping'}; setValue writes single values`);
  }
  const context: Context = Array.isArray(parent) ? (flow ? 'flow-seq' : 'block-seq') : flow ? 'flow-map' : 'block-map';
  const range = source.valueIn(parent, key);
  const keyRange = source.keyIn(parent, key);
  if (!range) {
    // `key:` with nothing after it: write the value after the colon.
    if (!keyRange) fail(`${show(path)} is an empty list item; setValue can't fill it`);
    const colon = src.indexOf(':', keyRange.end.offset);
    const after = src.slice(colon + 1, contentEnd(src, newlineAfter(src, colon)));
    return { from: colon + 1, to: colon + 1, insert: ' ' + format(value, '', context, after) };
  }
  guardShared(src, range, flow, path);
  const raw = src.slice(range.start.offset, range.end.offset);
  const between = keyRange ? src.slice(keyRange.end.offset, range.start.offset) : '';
  if (between.includes('\n') || (current === '' && /^\|[+-]?$/.test(raw))) {
    fail(`${show(path)} is a block scalar (|); setValue writes single-line values`);
  }
  const after = flow ? '' : src.slice(range.end.offset, contentEnd(src, newlineAfter(src, range.end.offset)));
  return { from: range.start.offset, to: range.end.offset, insert: format(value, raw, context, after) };
}

/** Insert a whole line after the line holding `offset`. */
function lineAfter(src: string, offset: number, line: string): TextEdit {
  const newline = newlineAfter(src, offset);
  if (newline >= src.length) return { from: src.length, to: src.length, insert: eolOf(src) + line };
  return { from: newline + 1, to: newline + 1, insert: line + eolOf(src) };
}

function insertEdit(w: Walked, path: SourcePath, parent: Record<string, any>, key: string, flow: boolean, value: ScalarValue): TextEdit {
  const { src, source } = w;
  const keys = orderedKeys(source, parent);
  if (!keys.length) fail(`${show(path.slice(0, -1))} has no keys to place "${key}" beside`);
  if (flow) {
    const entry = `${keyText(key, true)}: ${format(value, '', 'flow-map', '')}`;
    const lastEnd = (source.valueIn(parent, keys[keys.length - 1]) ?? source.keyIn(parent, keys[keys.length - 1])!).end.offset;
    let sep = ', ';
    if (keys.length > 1) {
      const gap = src.slice(source.valueIn(parent, keys[0])!.end.offset, source.keyIn(parent, keys[1])!.start.offset);
      if (/^\s*,\s*$/.test(gap)) sep = gap;
    }
    return { from: lastEnd, to: lastEnd, insert: sep + entry };
  }
  const first = source.keyIn(parent, keys[0])!;
  const indent = ' '.repeat(first.start.column - 1);
  const extentEnd = (k: string) => (source.valueIn(parent, k) ?? source.keyIn(parent, k)!).end.offset;
  const multiLine = (k: string) => {
    const v = source.valueIn(parent, k);
    return !!v && v.start.line > source.keyIn(parent, k)!.start.line;
  };
  const line = `${indent}${keyText(key, false)}: ${format(value, '', 'block-map', '')}`;
  const after = (offset: number): TextEdit => lineAfter(src, offset, line);
  const firstBlock = keys.findIndex(multiLine);
  let lastSingle = -1;
  keys.forEach((k, i) => {
    if (!multiLine(k)) lastSingle = i;
  });
  if (firstBlock >= 0 && lastSingle < firstBlock) {
    if (lastSingle >= 0) return after(extentEnd(keys[lastSingle]));
    // Only multi-line siblings: go above the first one and the comment lines right above it.
    const blockKey = source.keyIn(parent, keys[firstBlock])!;
    let at = lineStartOf(src, blockKey.start.offset);
    if (/^\s*$/.test(src.slice(at, blockKey.start.offset))) {
      while (at > 0) {
        const prev = lineStartOf(src, at - 1);
        const above = src.slice(prev, at).replace(/\r?\n$/, '');
        if (!/^\s*#/.test(above) || above.indexOf('#') !== indent.length) break;
        at = prev;
      }
      return { from: at, to: at, insert: line + eolOf(src) };
    }
  }
  return after(extentEnd(keys[keys.length - 1]));
}

/** The indent step the document uses: its smallest indent, else two spaces. */
function indentUnit(src: string): number {
  let unit = 0;
  for (const m of src.matchAll(/^( +)[^\s#]/gm)) if (!unit || m[1].length < unit) unit = m[1].length;
  return unit || 2;
}

function insertIntoEmptyKey(w: Walked, path: SourcePath, key: string, value: ScalarValue): TextEdit {
  const { src, source } = w;
  const n = path.length;
  const parentKey = source.keyIn(w.containers[n - 2], path[n - 2]);
  if (!parentKey) fail(`${show(path.slice(0, -1))} is not a mapping: can't add "${key}" to it`);
  const indent = ' '.repeat(parentKey.start.column - 1 + indentUnit(src));
  return lineAfter(src, parentKey.end.offset, `${indent}${keyText(key, false)}: ${format(value, '', 'block-map', '')}`);
}

function insertIntoEmptyDocument(src: string, key: string, value: ScalarValue): TextEdit {
  const eol = eolOf(src);
  const lead = src && !src.endsWith('\n') ? eol : '';
  return { from: src.length, to: src.length, insert: `${lead}${keyText(key, false)}: ${format(value, '', 'block-map', '')}${eol}` };
}

/** `doc` with `value` at `path`, copying only the containers on the way. */
function setIn(node: any, path: SourcePath, i: number, value: ScalarValue): any {
  if (i === path.length) return value;
  const copy: any = Array.isArray(node) ? [...node] : { ...(node ?? {}) };
  copy[path[i]] = setIn(node?.[path[i]], path, i + 1, value);
  return copy;
}

/** `doc` without the key at `path`; a mapping left empty becomes null. */
function deleteIn(node: any, path: SourcePath, i: number): any {
  const copy: any = Array.isArray(node) ? [...node] : { ...node };
  if (i === path.length - 1) {
    delete copy[path[i]];
    return Object.keys(copy).length ? copy : null;
  }
  copy[path[i]] = deleteIn(node[path[i]], path, i + 1);
  return copy;
}

function deepEqual(a: any, b: any): boolean {
  if (a === b) return true;
  if (!isContainer(a) || !isContainer(b) || Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  for (const k of ka) if (!has(b, k) || !deepEqual(a[k], b[k])) return false;
  return true;
}

function finish(w: Walked, edits: TextEdit[], path: SourcePath, expected: any, options: EditOptions): TextEdit[] {
  if (options.verify === false) return edits;
  let doc: any;
  try {
    doc = parseYaml(applyEdits(w.src, edits));
  } catch (error) {
    fail(`editing ${show(path)} would break the YAML (${error instanceof Error ? error.message : error}); nothing was written`);
  }
  if (!deepEqual(doc, expected)) fail(`editing ${show(path)} would change more than that value; nothing was written`);
  return edits;
}

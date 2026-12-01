'use strict';

/**
 * diagnostics.ts — compile errors and warnings that point at the text they
 * are about. The compiler works on plain parsed values and on copies it makes
 * of them (sections, delayed entries, repeats); a `Trace` follows those copies
 * back to the parsed document so a `YamlSource` can say where they are written.
 */

import { SourceRange, YamlError, YamlSource } from './yaml';

/** A compile error. `range` is set when the compile was given the score's `YamlSource`. */
export class CompileError extends Error {
  range?: SourceRange;
  constructor(message: string, range?: SourceRange) {
    super(message);
    if (range) this.range = range;
  }
}

/** An error or warning, ready for an editor to underline. */
export interface Diagnostic {
  severity: 'error' | 'warning';
  message: string;
  range?: SourceRange;
}

/** A thrown parse or compile error as a diagnostic, with its range when it has one. */
export function errorDiagnostic(error: unknown): Diagnostic {
  const message = error instanceof Error ? error.message : String(error);
  const range = error instanceof YamlError || error instanceof CompileError ? error.range : undefined;
  return range ? { severity: 'error', message, range } : { severity: 'error', message };
}

/** Where a value sits: a key of a container. */
export interface Origin {
  container: object;
  key: string | number;
}

/** Follows the compiler's copies back to the parsed document. Internal. */
export class Trace {
  private readonly copies = new WeakMap<object, (key: string) => Origin | undefined>();

  constructor(readonly source: YamlSource) {}

  /** `copy` was made from another container: `from(key)` says where its `key` came from. */
  link(copy: object, from: (key: string) => Origin | undefined): void {
    this.copies.set(copy, from);
  }

  /** The written place of `key` in `container`, through any copies. */
  resolve(container: unknown, key: string | number): Origin | undefined {
    let origin: Origin | undefined =
      container && typeof container === 'object' ? { container, key } : undefined;
    for (let hops = 0; origin && hops < 64; hops++) {
      const from = this.copies.get(origin.container);
      if (!from) return origin;
      origin = from(String(origin.key));
    }
    return origin;
  }

  key(container: unknown, key: string | number): SourceRange | undefined {
    const origin = this.resolve(container, key);
    return origin && this.source.keyIn(origin.container, origin.key);
  }

  value(container: unknown, key: string | number): SourceRange | undefined {
    const origin = this.resolve(container, key);
    return origin && this.source.valueIn(origin.container, origin.key);
  }

  /** The value's range, or its key's when the value is empty. */
  place(container: unknown, key: string | number): SourceRange | undefined {
    return this.value(container, key) ?? this.key(container, key);
  }

  /**
   * Narrow `range` to where `text` is written inside it, when it is there
   * verbatim exactly once (an escaped or generated string is not).
   */
  within(range: SourceRange | undefined, text: string): SourceRange | undefined {
    if (!range || !text) return undefined;
    const written = this.source.text.slice(range.start.offset, range.end.offset);
    const at = written.indexOf(text);
    if (at === -1 || written.indexOf(text, at + 1) !== -1) return undefined;
    const start = range.start.offset + at;
    return this.source.range(start, start + text.length);
  }

  /** Where token `token` first stands on its own inside `range` (a measure). */
  token(range: SourceRange | undefined, token: string): SourceRange | undefined {
    if (!range || !token) return undefined;
    const written = this.source.text.slice(range.start.offset, range.end.offset);
    const before = /[\s[({|=]/;
    const after = /[\s\])}<>~:.|=]/;
    for (let at = written.indexOf(token); at !== -1; at = written.indexOf(token, at + 1)) {
      const end = at + token.length;
      if ((at === 0 || before.test(written[at - 1])) && (end === written.length || after.test(written[end]))) {
        const start = range.start.offset + at;
        return this.source.range(start, start + token.length);
      }
    }
    return undefined;
  }
}

/** `error` with `range`, unless it already has one (the innermost place wins). */
export function located(error: unknown, range: SourceRange | undefined): unknown {
  if (!range || !(error instanceof Error)) return error;
  if (error instanceof CompileError && error.range) return error;
  const out = new CompileError(error.message, range);
  out.stack = error.stack;
  return out;
}

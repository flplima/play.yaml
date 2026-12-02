/**
 * agents-block.ts - the marked pointer block `play-yaml-agents` keeps in a
 * project's AGENTS.md. Pure text in, text out, so the tests need no disk.
 */

export const BLOCK_START = '<!-- play-yaml:start -->';
export const BLOCK_END = '<!-- play-yaml:end -->';

/** Where the rules file sits once the package is installed. */
export const RULES_PATH = 'node_modules/@play.yaml/cli/agents.md';

/** The block as written to AGENTS.md, markers included, no trailing newline. */
export function pointerBlock(rulesPath: string = RULES_PATH): string {
  return [
    BLOCK_START,
    '## play.yaml scores',
    '',
    `Before you write or edit a \`.play.yaml\` score, read \`${rulesPath}\`.`,
    'Compile every score with `npx play-yaml -i <score> --json` and fix every warning.',
    BLOCK_END,
  ].join('\n');
}

export interface Inserted {
  text: string;
  /** `created` for a new file, `updated` when a marked block was replaced, `appended` when one was added, `unchanged` when nothing differs. */
  action: 'created' | 'updated' | 'appended' | 'unchanged';
}

/**
 * Put `block` into `existing` (null when the file is missing). A marked block
 * is replaced in place; anything outside the markers is kept byte for byte.
 * Without a block, it goes at the end after one blank line.
 */
export function insertBlock(existing: string | null, block: string): Inserted {
  if (existing === null) return { text: block + '\n', action: 'created' };
  const start = existing.indexOf(BLOCK_START);
  const end = start < 0 ? -1 : existing.indexOf(BLOCK_END, start);
  if (start >= 0 && end >= 0) {
    const text = existing.slice(0, start) + block + existing.slice(end + BLOCK_END.length);
    return { text, action: text === existing ? 'unchanged' : 'updated' };
  }
  const lead = existing === '' ? '' : existing.replace(/\n*$/, '') + '\n\n';
  return { text: lead + block + '\n', action: 'appended' };
}

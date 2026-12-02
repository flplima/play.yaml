import { parseYamlWithSource } from '@play.yaml/core';

let last: ReturnType<typeof parseYamlWithSource> | null = null;

/**
 * `parseYamlWithSource`, remembering the last text. The editor's scrub grips and
 * the compile read every edit of the score, and one parse is enough for both.
 */
export function parseScore(text: string): ReturnType<typeof parseYamlWithSource> {
  if (last?.source.text !== text) last = parseYamlWithSource(text);
  return last;
}

/**
 * commandSearch.ts: which commands the palette lists for a query, and in what order.
 */
export interface Searchable {
  id: string;
  title: string;
  keywords?: string;
}

/** Lower case, accents dropped: "fur elise" finds "Für Elise". */
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

const startsAWord = (text: string, at: number) => at === 0 || !/[\p{L}\p{N}]/u.test(text[at - 1]);

/** 2 where `term` starts a word of `text`, 1 where it is only inside one, 0 where it is not there. */
function contains(text: string, term: string): 0 | 1 | 2 {
  let found: 0 | 1 = 0;
  for (let at = text.indexOf(term); at >= 0; at = text.indexOf(term, at + 1)) {
    if (startsAWord(text, at)) return 2;
    found = 1;
  }
  return found;
}

/** The letters of `term` in order, the first one starting a word: "prl" for "piano roll". */
function abbreviates(text: string, term: string): boolean {
  for (let start = 0; start < text.length; start++) {
    if (text[start] !== term[0] || !startsAWord(text, start)) continue;
    let next = 1;
    for (let i = start + 1; i < text.length && next < term.length; i++) if (text[i] === term[next]) next++;
    if (next === term.length) return true;
  }
  return false;
}

function termScore(title: string, keywords: string, term: string): number {
  const inTitle = contains(title, term);
  if (inTitle === 2) return 100;
  const inKeywords = contains(keywords, term);
  if (inKeywords === 2) return 60;
  if (inTitle) return 40;
  if (inKeywords) return 20;
  return abbreviates(title, term) ? 10 : 0;
}

/**
 * Empty query: the recently used first (newest first), then the rest as given.
 * Otherwise every word of the query has to match the title or the keywords;
 * the best match comes first, and among equals the recently used.
 */
export function searchCommands<T extends Searchable>(commands: readonly T[], query: string, recent: readonly string[] = []): T[] {
  const terms = fold(query).split(/\s+/).filter(Boolean);
  const age = (c: T) => {
    const at = recent.indexOf(c.id);
    return at < 0 ? recent.length : at;
  };
  return commands
    .map((command, order) => {
      const title = fold(command.title);
      const keywords = fold(command.keywords ?? '');
      const scores = terms.map((term) => termScore(title, keywords, term));
      return { command, order, score: scores.includes(0) ? -1 : scores.reduce((a, b) => a + b, 0) };
    })
    .filter((m) => m.score >= 0)
    .sort((a, b) => b.score - a.score || age(a.command) - age(b.command) || a.order - b.order)
    .map((m) => m.command);
}

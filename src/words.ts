export const ABBREVIATIONS: ReadonlySet<string> = new Set([
  "a.m",
  "approx",
  "apr",
  "aug",
  "co",
  "dec",
  "dr",
  "e.g",
  "etc",
  "feb",
  "fig",
  "i.e",
  "inc",
  "jan",
  "jr",
  "jul",
  "jun",
  "ltd",
  "mar",
  "mr",
  "mrs",
  "ms",
  "no",
  "nov",
  "oct",
  "p.m",
  "sep",
  "sept",
  "sr",
  "st",
  "u.s",
  "vol",
  "vs",
]);

export const SUBORDINATING_WORDS: ReadonlySet<string> = new Set([
  "after",
  "although",
  "because",
  "before",
  "if",
  "once",
  "since",
  "though",
  "unless",
  "until",
  "when",
  "whenever",
  "where",
  "whereas",
  "which",
  "while",
  "who",
  "whom",
  "whose",
]);

export const COORDINATING_WORDS: ReadonlySet<string> = new Set([
  "and",
  "but",
  "nor",
  "or",
  "so",
  "yet",
]);

export const ADVERBIAL_WORDS: ReadonlySet<string> = new Set([
  "also",
  "anyway",
  "besides",
  "furthermore",
  "however",
  "instead",
  "meanwhile",
  "moreover",
  "otherwise",
  "still",
  "then",
  "therefore",
  "thus",
]);

export const NEGATION_WORDS: ReadonlySet<string> = new Set([
  "aren't",
  "can't",
  "cannot",
  "couldn't",
  "didn't",
  "doesn't",
  "don't",
  "hadn't",
  "hasn't",
  "haven't",
  "isn't",
  "never",
  "no",
  "nobody",
  "none",
  "nor",
  "not",
  "nothing",
  "nowhere",
  "shouldn't",
  "wasn't",
  "weren't",
  "without",
  "won't",
  "wouldn't",
]);

export const SOFT_BREAK_WORDS: ReadonlySet<string> = new Set([
  "about",
  "as",
  "by",
  "for",
  "from",
  "in",
  "into",
  "like",
  "of",
  "on",
  "than",
  "that",
  "to",
  "with",
]);

export type ClauseTrigger = "subord" | "coord" | "adverb";

function isAsciiLetterCode(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

/**
 * Normalize a prose token to lowercase ASCII letters/apostrophes for dictionary lookup.
 * Returns null if the token contains no letters or exceeds dictionary length bounds.
 */
export function normalizeWord(word: string): string | null {
  if (word.length === 0 || word.length > 48) {
    return null;
  }

  let normalized = "";
  for (let i = 0; i < word.length; i++) {
    const code = word.charCodeAt(i);
    if (code === 0x20_19) {
      // Right single quotation mark -> ASCII apostrophe
      normalized += "'";
    } else if (code >= 65 && code <= 90) {
      normalized += String.fromCharCode(code + 32);
    } else {
      normalized += word.charAt(i);
    }
  }

  let start = 0;
  while (start < normalized.length && !isAsciiLetterCode(normalized.charCodeAt(start))) {
    start++;
  }
  let end = normalized.length;
  while (
    end > start &&
    !isAsciiLetterCode(normalized.charCodeAt(end - 1)) &&
    normalized.charCodeAt(end - 1) !== 39
  ) {
    end--;
  }

  if (end <= start) {
    return null;
  }
  return normalized.slice(start, end);
}

export function classifyClauseTrigger(word: string): ClauseTrigger | null {
  const normalized = normalizeWord(word);
  if (normalized === null) {
    return null;
  }
  if (SUBORDINATING_WORDS.has(normalized)) {
    return "subord";
  }
  if (COORDINATING_WORDS.has(normalized)) {
    return "coord";
  }
  if (ADVERBIAL_WORDS.has(normalized)) {
    return "adverb";
  }
  return null;
}

export function isSoftBreakWord(word: string): boolean {
  const normalized = normalizeWord(word);
  return normalized !== null && SOFT_BREAK_WORDS.has(normalized);
}

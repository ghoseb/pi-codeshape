import type { Theme, ThemeColor } from "@earendil-works/pi-coding-agent";
import {
  findClosingBacktick,
  isAsciiAlnum,
  isAsciiAlpha,
  isAsciiDigit,
  isAsciiLower,
  isAsciiUpper,
  isAsciiWhitespace,
  isEscapableMarkdownChar,
  matchAutolink,
  matchBareUrl,
  matchEmphasisSpan,
  matchInlineLatex,
  matchMarkdownImage,
  matchMarkdownLink,
  skipAnsiSequence,
} from "./inline.js";
import {
  ADVERBIAL_WORDS,
  COORDINATING_WORDS,
  NEGATION_WORDS,
  SUBORDINATING_WORDS,
  normalizeWord,
} from "./words.js";

export interface SemanticPalette {
  readonly keyword: string;
  readonly negation: string;
  readonly string: string;
  readonly number: string;
  readonly entity: string;
  readonly muted: string;
  readonly restoreFg: string;
  readonly fingerprint: string;
}

const DEFAULT_FG_RESET = "\u001b[39m";

/**
 * Fallback truecolor palette matching simplex-agent when no Pi Theme is available
 * (e.g. unit tests or non-interactive runs).
 */
export const DEFAULT_PALETTE: SemanticPalette = {
  keyword: "\u001b[38;2;196;114;251m",
  negation: "\u001b[38;2;255;77;141m",
  string: "\u001b[38;2;98;192;115m",
  number: "\u001b[38;2;255;178;36m",
  entity: "\u001b[38;2;82;168;255m",
  muted: "\u001b[38;2;111;111;111m",
  restoreFg: DEFAULT_FG_RESET,
  fingerprint: "default",
};

const NUMBER_SUFFIXES: ReadonlyArray<string> = [
  "bn",
  "ms",
  "us",
  "ns",
  "px",
  "KB",
  "MB",
  "GB",
  "TB",
  "kb",
  "mb",
  "gb",
  "tb",
  "st",
  "nd",
  "rd",
  "th",
  "%",
  "k",
  "K",
  "m",
  "M",
  "B",
  "x",
  "s",
];

function safeGetFgAnsi(theme: Theme, token: ThemeColor): string {
  try {
    return theme.getFgAnsi(token);
  } catch {
    return "";
  }
}

export function buildSemanticPalette(
  theme: Theme | null | undefined,
  surfaceToken?: ThemeColor,
): SemanticPalette {
  if (theme === null || theme === undefined) {
    return DEFAULT_PALETTE;
  }

  const keyword = safeGetFgAnsi(theme, "syntaxKeyword") || safeGetFgAnsi(theme, "accent");
  const negation = safeGetFgAnsi(theme, "error");
  const string = safeGetFgAnsi(theme, "syntaxString") || safeGetFgAnsi(theme, "success");
  const number = safeGetFgAnsi(theme, "syntaxNumber") || safeGetFgAnsi(theme, "warning");
  const entity = safeGetFgAnsi(theme, "syntaxType") || safeGetFgAnsi(theme, "syntaxFunction");
  const muted = safeGetFgAnsi(theme, "muted") || safeGetFgAnsi(theme, "dim");
  const surfaceFg = surfaceToken !== undefined ? safeGetFgAnsi(theme, surfaceToken) : "";
  const restoreFg = surfaceFg.length > 0 ? surfaceFg : DEFAULT_FG_RESET;
  const fingerprint = `${keyword}|${negation}|${string}|${number}|${entity}|${muted}|${restoreFg}`;

  return {
    keyword,
    negation,
    string,
    number,
    entity,
    muted,
    restoreFg,
    fingerprint,
  };
}

function wrapFg(color: string, restoreFg: string, text: string): string {
  if (color.length === 0) {
    return text;
  }
  return `${color}${text}${restoreFg}`;
}

function matchHtmlTagOrComment(text: string, start: number): number | null {
  if (text.charCodeAt(start) !== 60) {
    return null;
  }
  if (text.startsWith("<!--", start)) {
    const close = text.indexOf("-->", start + 4);
    return close >= 0 ? close + 3 : null;
  }
  if (start + 2 >= text.length) {
    return null;
  }
  const next = text.charCodeAt(start + 1);
  if (next === 47 || isAsciiAlpha(next)) {
    const close = text.indexOf(">", start + 2);
    if (close > start + 1 && !text.slice(start, close).includes("\n")) {
      return close + 1;
    }
  }
  return null;
}

function matchQuotedString(text: string, start: number): number | null {
  let openLen: number;
  let close: string;
  const ch = text.charCodeAt(start);
  if (ch === 34) {
    openLen = 1;
    close = '"';
  } else if (ch === 0x20_1c) {
    openLen = 1;
    close = "\u201d";
  } else if (ch === 0x20_18) {
    openLen = 1;
    close = "\u2019";
  } else {
    return null;
  }

  const limit = Math.min(text.length, start + 244);
  for (let scan = start + openLen; scan < limit; scan++) {
    const c = text.charCodeAt(scan);
    if (c === 10) {
      return null;
    }
    // Leave quotes containing inline code or links to Markdown
    if (c === 96) {
      return null;
    }
    if (text.startsWith(close, scan)) {
      const inner = text.slice(start + openLen, scan);
      if (inner.length === 0 || inner.includes("](")) {
        return null;
      }
      return scan + close.length;
    }
  }
  return null;
}

function matchNumber(text: string, start: number): number | null {
  const len = text.length;
  let index = start;
  const first = text.charCodeAt(index);

  if (first === 36 || first === 0x20_ac || first === 0x00_a3) {
    index++;
  }

  if (index >= len || !isAsciiDigit(text.charCodeAt(index))) {
    return null;
  }
  while (index < len && isAsciiDigit(text.charCodeAt(index))) {
    index++;
  }

  while (index + 1 < len) {
    const sep = text.charCodeAt(index);
    if ((sep === 46 || sep === 44 || sep === 58) && isAsciiDigit(text.charCodeAt(index + 1))) {
      index++;
      while (index < len && isAsciiDigit(text.charCodeAt(index))) {
        index++;
      }
    } else {
      break;
    }
  }

  for (const suffix of NUMBER_SUFFIXES) {
    if (text.startsWith(suffix, index)) {
      const after = index + suffix.length;
      if (after >= len || !isAsciiAlnum(text.charCodeAt(after))) {
        index = after;
        break;
      }
    }
  }

  return index;
}

function isWordChar(code: number): boolean {
  return isAsciiAlnum(code) || code === 39 || code === 45 || code === 0x20_19;
}

function isAcronym(word: string): boolean {
  let stem = word;
  if (word.endsWith("'s") || word.endsWith("\u2019s")) {
    stem = word.slice(0, -2);
  }
  if (stem.length < 2) {
    return false;
  }
  for (let i = 0; i < stem.length; i++) {
    if (!isAsciiUpper(stem.charCodeAt(i))) {
      return false;
    }
  }
  return true;
}

function isProperNoun(word: string): boolean {
  if (word.length < 2) {
    return false;
  }
  return isAsciiUpper(word.charCodeAt(0)) && isAsciiLower(word.charCodeAt(1));
}

function classifyWordColor(
  word: string,
  isSentenceStart: boolean,
  palette: SemanticPalette,
): string {
  const normalized = normalizeWord(word);
  if (normalized !== null) {
    if (NEGATION_WORDS.has(normalized)) {
      return palette.negation;
    }
    if (
      SUBORDINATING_WORDS.has(normalized) ||
      COORDINATING_WORDS.has(normalized) ||
      ADVERBIAL_WORDS.has(normalized)
    ) {
      return palette.keyword;
    }
  }

  if (isAcronym(word)) {
    return palette.entity;
  }
  if (!isSentenceStart && isProperNoun(word)) {
    return palette.entity;
  }
  return "";
}

function isInlineDelimCode(code: number): boolean {
  return code === 42 || code === 95 || code === 126;
}

function isMutedPunctuation(code: number): boolean {
  return (
    code === 46 || // .
    code === 44 || // ,
    code === 59 || // ;
    code === 58 || // :
    code === 33 || // !
    code === 63 || // ?
    code === 40 || // (
    code === 41 || // )
    code === 0x20_14 || // —
    code === 0x20_13 || // –
    code === 0x20_26 // …
  );
}

function isFlankingBoundaryCode(code: number): boolean {
  return (
    isAsciiWhitespace(code) ||
    isMutedPunctuation(code) ||
    code === 34 || // "
    code === 39 || // '
    code === 91 || // [
    code === 93 || // ]
    code === 123 || // {
    code === 125 || // }
    code === 45 || // -
    code === 47 // /
  );
}

/**
 * Applies semantic foreground highlighting to a shaped Markdown prose line while
 * preserving all inline Markdown delimiters (`**`, `*`, `~~`, `` `code` ``, links,
 * images, autolinks, bare URLs, HTML comments/tags, and LaTeX) for Pi's Markdown renderer.
 */
export function highlightProseLine(
  text: string,
  startsSentence: boolean,
  palette: SemanticPalette,
  kind: "prose" | "parenthetical" = "prose",
): string {
  if (text.length === 0) {
    return text;
  }

  const len = text.length;
  let out = "";
  let index = 0;
  let firstWord = startsSentence;
  const mutedMode = kind === "parenthetical";

  while (index < len) {
    const code = text.charCodeAt(index);

    if (isAsciiWhitespace(code)) {
      const start = index;
      while (index < len && isAsciiWhitespace(text.charCodeAt(index))) {
        index++;
      }
      out += text.slice(start, index);
      continue;
    }

    if (code === 27) {
      const end = skipAnsiSequence(text, index);
      const nextIdx = end > index ? end : index + 1;
      out += text.slice(index, nextIdx);
      index = nextIdx;
      continue;
    }

    // Backslash escape or \( / \[ LaTeX
    if (code === 92 && index + 1 < len) {
      const latexEnd = matchInlineLatex(text, index);
      if (latexEnd !== null) {
        out += text.slice(index, latexEnd);
        index = latexEnd;
        firstWord = false;
        continue;
      }
      if (isEscapableMarkdownChar(text.charAt(index + 1))) {
        out += text.slice(index, index + 2);
        index += 2;
        firstWord = false;
        continue;
      }
    }

    // Inline code span: pass through untouched for Pi's Markdown renderer
    if (code === 96) {
      const closeEnd = findClosingBacktick(text, index);
      if (closeEnd !== null) {
        out += text.slice(index, closeEnd);
        index = closeEnd;
        firstWord = false;
        continue;
      }
    }

    // Inline LaTeX $...$ / $$...$$: pass through untouched
    if (code === 36) {
      const latexEnd = matchInlineLatex(text, index);
      if (latexEnd !== null) {
        out += text.slice(index, latexEnd);
        index = latexEnd;
        firstWord = false;
        continue;
      }
    }

    // Emphasis spans (**bold**, *italic*, ~~del~~): keep delimiters outside ANSI
    if (code === 42 || code === 95 || code === 126) {
      const span = matchEmphasisSpan(text, index);
      if (span !== null) {
        const inner = highlightProseLine(
          text.slice(span.innerStart, span.innerEnd),
          firstWord,
          palette,
          kind,
        );
        out += `${span.delim}${inner}${span.delim}`;
        index = span.nextIndex;
        firstWord = false;
        continue;
      }
    }

    // Markdown image: pass through untouched
    if (code === 33 && index + 1 < len && text.charCodeAt(index + 1) === 91) {
      const img = matchMarkdownImage(text, index);
      if (img !== null) {
        out += text.slice(index, img.end);
        index = img.end;
        firstWord = false;
        continue;
      }
    }

    // Markdown link: pass through untouched
    if (code === 91) {
      const link = matchMarkdownLink(text, index);
      if (link !== null) {
        out += text.slice(index, link.end);
        index = link.end;
        firstWord = false;
        continue;
      }
    }

    // Autolink or HTML tag/comment: pass through untouched
    if (code === 60) {
      const auto = matchAutolink(text, index);
      if (auto !== null) {
        out += text.slice(index, auto.end);
        index = auto.end;
        firstWord = false;
        continue;
      }
      const htmlEnd = matchHtmlTagOrComment(text, index);
      if (htmlEnd !== null) {
        out += text.slice(index, htmlEnd);
        index = htmlEnd;
        continue;
      }
    }

    // Bare URL: pass through untouched
    if (code === 104 || code === 102) {
      const urlEnd = matchBareUrl(text, index);
      if (urlEnd !== null) {
        out += text.slice(index, urlEnd);
        index = urlEnd;
        firstWord = false;
        continue;
      }
    }

    if (mutedMode) {
      // Muted parenthetical run up to next special Markdown delimiter.
      // Keep whitespace/punctuation immediately touching `*`, `_`, or `~` outside
      // ANSI escape sequences so CommonMark left/right-flanking emphasis rules stay intact.
      const start = index;
      index++;
      while (index < len) {
        const c = text.charCodeAt(index);
        if (
          c === 96 ||
          c === 42 ||
          c === 95 ||
          c === 126 ||
          c === 91 ||
          c === 33 ||
          c === 60 ||
          c === 36 ||
          c === 92 ||
          c === 27
        ) {
          break;
        }
        index++;
      }

      let leadEnd = start;
      if (start > 0 && isInlineDelimCode(text.charCodeAt(start - 1))) {
        while (leadEnd < index && isFlankingBoundaryCode(text.charCodeAt(leadEnd))) {
          leadEnd++;
        }
      }

      let trailStart = index;
      if (index < len && isInlineDelimCode(text.charCodeAt(index))) {
        while (trailStart > leadEnd && isFlankingBoundaryCode(text.charCodeAt(trailStart - 1))) {
          trailStart--;
        }
      }

      if (leadEnd > start) {
        out += text.slice(start, leadEnd);
      }
      if (trailStart > leadEnd) {
        out += wrapFg(palette.muted, palette.restoreFg, text.slice(leadEnd, trailStart));
      }
      if (index > trailStart) {
        out += text.slice(trailStart, index);
      }
      firstWord = false;
      continue;
    }

    // Quoted string
    if (code === 34 || code === 0x20_1c || code === 0x20_18) {
      const quoteEnd = matchQuotedString(text, index);
      if (quoteEnd !== null) {
        out += wrapFg(palette.string, palette.restoreFg, text.slice(index, quoteEnd));
        index = quoteEnd;
        firstWord = false;
        continue;
      }
    }

    // Number (with optional currency prefix & unit suffix)
    if (isAsciiDigit(code) || code === 36 || code === 0x20_ac || code === 0x00_a3) {
      const numEnd = matchNumber(text, index);
      if (numEnd !== null) {
        out += wrapFg(palette.number, palette.restoreFg, text.slice(index, numEnd));
        index = numEnd;
        firstWord = false;
        continue;
      }
    }

    // Alphabetic word
    if (isAsciiAlpha(code)) {
      const start = index;
      index++;
      while (index < len && isWordChar(text.charCodeAt(index))) {
        index++;
      }
      const word = text.slice(start, index);
      const color = classifyWordColor(word, firstWord, palette);
      out += color.length > 0 ? wrapFg(color, palette.restoreFg, word) : word;
      firstWord = false;
      continue;
    }

    // Muted prose punctuation (leave unwrapped when immediately adjacent to
    // emphasis delimiters so ANSI escapes never break CommonMark flanking rules)
    if (isMutedPunctuation(code)) {
      const touchesDelim =
        (index > 0 && isInlineDelimCode(text.charCodeAt(index - 1))) ||
        (index + 1 < len && isInlineDelimCode(text.charCodeAt(index + 1)));
      const ch = text.charAt(index);
      out += touchesDelim ? ch : wrapFg(palette.muted, palette.restoreFg, ch);
      index++;
      continue;
    }

    // Any other character (including surrogate pairs)
    const cp = text.codePointAt(index);
    const step = cp !== undefined && cp > 0xff_ff ? 2 : 1;
    out += text.slice(index, index + step);
    index += step;
  }

  return out;
}

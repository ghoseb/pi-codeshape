import { visibleWidth } from "@earendil-works/pi-tui";

export interface MarkdownLinkMatch {
  readonly labelStart: number;
  readonly labelEnd: number;
  readonly urlStart: number;
  readonly urlEnd: number;
  readonly end: number;
}

export interface AutolinkMatch {
  readonly urlStart: number;
  readonly urlEnd: number;
  readonly end: number;
}

export type EmphasisKind = "strikethrough" | "bold_italic" | "bold" | "italic";

export interface EmphasisMatch {
  readonly kind: EmphasisKind;
  readonly delim: string;
  readonly innerStart: number;
  readonly innerEnd: number;
  readonly nextIndex: number;
}

const ESCAPABLE_MARKDOWN = new Set([
  "\\",
  "`",
  "*",
  "_",
  "{",
  "}",
  "[",
  "]",
  "(",
  ")",
  "#",
  "+",
  "-",
  ".",
  "!",
  "~",
  "<",
  ">",
  "|",
]);

const EMPHASIS_RULES: ReadonlyArray<{
  readonly delim: string;
  readonly kind: EmphasisKind;
  readonly underscore: boolean;
}> = [
  { delim: "~~", kind: "strikethrough", underscore: false },
  { delim: "***", kind: "bold_italic", underscore: false },
  { delim: "___", kind: "bold_italic", underscore: true },
  { delim: "**", kind: "bold", underscore: false },
  { delim: "__", kind: "bold", underscore: true },
  { delim: "*", kind: "italic", underscore: false },
  { delim: "_", kind: "italic", underscore: true },
];

export function isAsciiWhitespace(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13 || code === 11 || code === 12;
}

export function isAsciiUpper(code: number): boolean {
  return code >= 65 && code <= 90;
}

export function isAsciiLower(code: number): boolean {
  return code >= 97 && code <= 122;
}

export function isAsciiAlpha(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

export function isAsciiDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

export function isAsciiAlnum(code: number): boolean {
  return isAsciiAlpha(code) || isAsciiDigit(code);
}

export function isCodeIdentChar(code: number): boolean {
  return isAsciiAlnum(code) || code === 95;
}

export function isEscapableMarkdownChar(ch: string): boolean {
  return ESCAPABLE_MARKDOWN.has(ch);
}

/**
 * Fast terminal display width: avoids Intl.Segmenter / ANSI parsing for pure printable ASCII.
 */
export function fastDisplayWidth(text: string): number {
  const len = text.length;
  for (let i = 0; i < len; i++) {
    const code = text.charCodeAt(i);
    if (code < 32 || code >= 127) {
      return visibleWidth(text);
    }
  }
  return len;
}

export function findClosingBacktick(text: string, openStart: number): number | null {
  const len = text.length;
  let ticks = 0;
  while (openStart + ticks < len && text.charCodeAt(openStart + ticks) === 96) {
    ticks++;
  }
  if (ticks === 0) {
    return null;
  }

  let scan = openStart + ticks;
  while (scan < len) {
    if (text.charCodeAt(scan) === 96) {
      let closeTicks = 0;
      while (scan + closeTicks < len && text.charCodeAt(scan + closeTicks) === 96) {
        closeTicks++;
      }
      if (closeTicks === ticks) {
        return scan + closeTicks;
      }
      scan += closeTicks;
    } else {
      scan++;
    }
  }
  return null;
}

export function stripInlineCodeDelimiters(span: string): string {
  let ticks = 0;
  while (ticks < span.length && span.charCodeAt(ticks) === 96) {
    ticks++;
  }
  if (ticks === 0 || span.length < ticks * 2) {
    return span;
  }
  let inner = span.slice(ticks, span.length - ticks);
  if (
    inner.length >= 2 &&
    inner.charCodeAt(0) === 32 &&
    inner.charCodeAt(inner.length - 1) === 32
  ) {
    let allSpaces = true;
    for (let i = 0; i < inner.length; i++) {
      if (inner.charCodeAt(i) !== 32) {
        allSpaces = false;
        break;
      }
    }
    if (!allSpaces) {
      inner = inner.slice(1, inner.length - 1);
    }
  }
  return inner;
}

function matchBracketedUrl(
  text: string,
  openBracket: number,
  requireLabel: boolean,
): MarkdownLinkMatch | null {
  const len = text.length;
  if (openBracket >= len || text.charCodeAt(openBracket) !== 91) {
    return null;
  }

  let scan = openBracket + 1;
  while (scan < len && text.charCodeAt(scan) !== 93 && text.charCodeAt(scan) !== 10) {
    if (text.charCodeAt(scan) === 92 && scan + 1 < len) {
      scan += 2;
      continue;
    }
    scan++;
  }
  if (requireLabel && scan <= openBracket + 1) {
    return null;
  }
  if (scan + 1 >= len || text.charCodeAt(scan) !== 93) {
    return null;
  }

  const labelEnd = scan;
  const opener = text.charCodeAt(scan + 1);

  // Reference-style link: [label][ref] or collapsed [label][]
  if (opener === 91) {
    const refStart = scan + 2;
    let refScan = refStart;
    while (
      refScan < len &&
      text.charCodeAt(refScan) !== 93 &&
      text.charCodeAt(refScan) !== 91 &&
      text.charCodeAt(refScan) !== 10
    ) {
      if (text.charCodeAt(refScan) === 92 && refScan + 1 < len) {
        refScan += 2;
        continue;
      }
      refScan++;
    }
    if (refScan < len && text.charCodeAt(refScan) === 93) {
      return {
        labelStart: openBracket + 1,
        labelEnd,
        urlStart: refStart,
        urlEnd: refScan,
        end: refScan + 1,
      };
    }
    return null;
  }

  if (scan + 2 >= len || opener !== 40) {
    return null;
  }

  const urlStart = scan + 2;
  scan = urlStart;
  let depth = 1;
  while (scan < len && text.charCodeAt(scan) !== 10) {
    const ch = text.charCodeAt(scan);
    if (ch === 40) {
      depth++;
    } else if (ch === 41) {
      depth--;
      if (depth === 0) {
        if (scan === urlStart) {
          return null;
        }
        return {
          labelStart: openBracket + 1,
          labelEnd,
          urlStart,
          urlEnd: scan,
          end: scan + 1,
        };
      }
    }
    scan++;
  }
  return null;
}

export function matchMarkdownLink(text: string, start: number): MarkdownLinkMatch | null {
  return matchBracketedUrl(text, start, true);
}

export function matchMarkdownImage(text: string, start: number): MarkdownLinkMatch | null {
  if (
    start + 3 >= text.length ||
    text.charCodeAt(start) !== 33 ||
    text.charCodeAt(start + 1) !== 91
  ) {
    return null;
  }
  return matchBracketedUrl(text, start + 1, false);
}

export function matchAutolink(text: string, start: number): AutolinkMatch | null {
  if (start >= text.length || text.charCodeAt(start) !== 60) {
    return null;
  }
  const rest = text.slice(start + 1);
  let minLen: number;
  if (rest.startsWith("https://")) {
    minLen = 9;
  } else if (rest.startsWith("http://") || rest.startsWith("file://")) {
    minLen = 8;
  } else {
    return null;
  }

  let close = -1;
  for (let i = 0; i < rest.length; i++) {
    const c = rest.charCodeAt(i);
    if (c === 62) {
      close = i;
      break;
    }
    if (isAsciiWhitespace(c)) {
      return null;
    }
  }
  if (close < minLen) {
    return null;
  }
  return {
    urlStart: start + 1,
    urlEnd: start + 1 + close,
    end: start + 1 + close + 1,
  };
}

export function matchBareUrl(text: string, start: number): number | null {
  let minLen: number;
  if (text.startsWith("https://", start)) {
    minLen = 9;
  } else if (text.startsWith("http://", start) || text.startsWith("file://", start)) {
    minLen = 8;
  } else {
    return null;
  }

  let end = start;
  while (end < text.length) {
    const c = text.charCodeAt(end);
    if (isAsciiWhitespace(c) || c === 41 || c === 62 || c === 93) {
      break;
    }
    end++;
  }
  while (end > start + minLen) {
    const prev = text.charCodeAt(end - 1);
    if (prev === 46 || prev === 44 || prev === 59 || prev === 58 || prev === 33 || prev === 63) {
      end--;
    } else {
      break;
    }
  }
  return end >= start + minLen ? end : null;
}

function isEscaped(text: string, index: number): boolean {
  let backslashes = 0;
  for (let i = index - 1; i >= 0 && text.charCodeAt(i) === 92; i--) {
    backslashes++;
  }
  return backslashes % 2 === 1;
}

function findUnescaped(text: string, needle: string, fromIndex: number): number {
  let pos = text.indexOf(needle, fromIndex);
  while (pos >= 0 && isEscaped(text, pos)) {
    pos = text.indexOf(needle, pos + needle.length);
  }
  return pos;
}

/**
 * Match inline LaTeX spans (`$$...$$`, `\(...\)`, `\[...\]`, `$...$`) using the same
 * currency/env-var guards as Pi's Markdown component so math stays atomic and uncolored.
 */
export function matchInlineLatex(text: string, start: number): number | null {
  if (start >= text.length) {
    return null;
  }
  const ch = text.charCodeAt(start);
  let opening: string;
  let closing: string;

  if (ch === 36) {
    // '$'
    if (start + 1 < text.length && text.charCodeAt(start + 1) === 36) {
      opening = "$$";
      closing = "$$";
    } else if (start + 1 < text.length && !isAsciiWhitespace(text.charCodeAt(start + 1))) {
      opening = "$";
      closing = "$";
    } else {
      return null;
    }
  } else if (ch === 92 && start + 1 < text.length) {
    // '\'
    const next = text.charCodeAt(start + 1);
    if (next === 40) {
      opening = String.raw`\(`;
      closing = String.raw`\)`;
    } else if (next === 91) {
      opening = String.raw`\[`;
      closing = String.raw`\]`;
    } else {
      return null;
    }
  } else {
    return null;
  }

  const closeIdx = findUnescaped(text, closing, start + opening.length);
  if (closeIdx < 0) {
    return null;
  }

  const inner = text.slice(start + opening.length, closeIdx);
  if (inner.length === 0 || inner.includes("\n")) {
    return null;
  }

  if (opening === "$") {
    const lastCode = inner.charCodeAt(inner.length - 1);
    if (isAsciiWhitespace(lastCode)) {
      return null;
    }
    if (inner.includes("`")) {
      return null;
    }
    const afterClose = closeIdx + 1;
    if (afterClose < text.length && isAsciiDigit(text.charCodeAt(afterClose))) {
      return null;
    }
    // Guard against shell env-var pairs like $FOO/$BAR
    if (
      /^[A-Z_][A-Z0-9_]*(?:[^A-Za-z0-9_\s])?$/.test(inner) &&
      afterClose < text.length &&
      /^[A-Za-z_][A-Za-z0-9_]*/.test(text.slice(afterClose))
    ) {
      return null;
    }
  }

  return closeIdx + closing.length;
}

function matchDelimitedSpan(
  text: string,
  start: number,
  delim: string,
): { readonly innerStart: number; readonly innerEnd: number; readonly nextIndex: number } | null {
  if (!text.startsWith(delim, start)) {
    return null;
  }
  const delimChar = delim.charCodeAt(0);
  if (start > 0 && text.charCodeAt(start - 1) === delimChar) {
    return null;
  }
  const innerStart = start + delim.length;
  if (innerStart >= text.length || isAsciiWhitespace(text.charCodeAt(innerStart))) {
    return null;
  }
  if (text.charCodeAt(innerStart) === delimChar) {
    return null;
  }

  let scan = innerStart;
  while (scan + delim.length <= text.length) {
    const code = text.charCodeAt(scan);
    if (code === 10) {
      return null;
    }
    if (code === 92 && scan + 1 < text.length) {
      scan += 2;
      continue;
    }
    if (text.startsWith(delim, scan)) {
      const afterClose = scan + delim.length;
      const extendedRun =
        (scan > innerStart && text.charCodeAt(scan - 1) === delimChar) ||
        (afterClose < text.length && text.charCodeAt(afterClose) === delimChar);
      if (scan === innerStart || isAsciiWhitespace(text.charCodeAt(scan - 1)) || extendedRun) {
        scan++;
        continue;
      }
      return {
        innerStart,
        innerEnd: scan,
        nextIndex: afterClose,
      };
    }
    scan++;
  }
  return null;
}

function matchUnderscoreSpan(
  text: string,
  start: number,
  delim: string,
): { readonly innerStart: number; readonly innerEnd: number; readonly nextIndex: number } | null {
  if (start > 0 && isCodeIdentChar(text.charCodeAt(start - 1))) {
    return null;
  }
  const span = matchDelimitedSpan(text, start, delim);
  if (span === null) {
    return null;
  }
  if (span.nextIndex < text.length && isCodeIdentChar(text.charCodeAt(span.nextIndex))) {
    return null;
  }
  return span;
}

export function matchEmphasisSpan(text: string, start: number): EmphasisMatch | null {
  for (const rule of EMPHASIS_RULES) {
    const span = rule.underscore
      ? matchUnderscoreSpan(text, start, rule.delim)
      : matchDelimitedSpan(text, start, rule.delim);
    if (span !== null) {
      return {
        kind: rule.kind,
        delim: rule.delim,
        innerStart: span.innerStart,
        innerEnd: span.innerEnd,
        nextIndex: span.nextIndex,
      };
    }
  }
  return null;
}

/**
 * Visible column width of Markdown prose as it will render in the terminal
 * (excluding hidden inline delimiters like `**`, `` ` ``, link URLs, etc.).
 */
export function renderedProseWidth(text: string): number {
  let cols = 0;
  let index = 0;
  const len = text.length;

  while (index < len) {
    const code = text.charCodeAt(index);

    if (code === 92 && index + 1 < len && isEscapableMarkdownChar(text.charAt(index + 1))) {
      cols += 1;
      index += 2;
      continue;
    }

    if (code === 96) {
      const closeEnd = findClosingBacktick(text, index);
      if (closeEnd !== null) {
        cols += fastDisplayWidth(stripInlineCodeDelimiters(text.slice(index, closeEnd)));
        index = closeEnd;
        continue;
      }
    }

    if (code === 36 || code === 92) {
      const latexEnd = matchInlineLatex(text, index);
      if (latexEnd !== null) {
        // Approximate rendered math width conservatively by inner content width
        cols += fastDisplayWidth(text.slice(index, latexEnd));
        index = latexEnd;
        continue;
      }
    }

    if (code === 42 || code === 95 || code === 126) {
      const span = matchEmphasisSpan(text, index);
      if (span !== null) {
        cols += renderedProseWidth(text.slice(span.innerStart, span.innerEnd));
        index = span.nextIndex;
        continue;
      }
    }

    if (code === 33 && index + 1 < len && text.charCodeAt(index + 1) === 91) {
      const img = matchMarkdownImage(text, index);
      if (img !== null) {
        const alt = text.slice(img.labelStart, img.labelEnd);
        cols += alt.length > 0 ? renderedProseWidth(alt) : 5;
        index = img.end;
        continue;
      }
    }

    if (code === 91) {
      const link = matchMarkdownLink(text, index);
      if (link !== null) {
        cols += renderedProseWidth(text.slice(link.labelStart, link.labelEnd));
        index = link.end;
        continue;
      }
    }

    if (code === 60) {
      const auto = matchAutolink(text, index);
      if (auto !== null) {
        cols += fastDisplayWidth(text.slice(auto.urlStart, auto.urlEnd));
        index = auto.end;
        continue;
      }
    }

    if (code >= 32 && code < 127) {
      cols += 1;
      index += 1;
      continue;
    }

    if (code === 27) {
      // Skip ANSI escape sequence
      const escEnd = skipAnsiSequence(text, index);
      index = escEnd > index ? escEnd : index + 1;
      continue;
    }

    // Collect contiguous non-ASCII run so grapheme clusters (emoji, ZWJ, combining marks) stay intact
    const runStart = index;
    index++;
    while (index < len) {
      const nextCode = text.charCodeAt(index);
      if (nextCode < 128) {
        break;
      }
      index++;
    }
    cols += visibleWidth(text.slice(runStart, index));
  }

  return cols;
}

export function skipAnsiSequence(text: string, start: number): number {
  const len = text.length;
  if (start + 1 >= len || text.charCodeAt(start) !== 27) {
    return start;
  }
  const second = text.charCodeAt(start + 1);
  if (second === 91) {
    // CSI: ESC [ ... final byte 0x40..0x7E
    let idx = start + 2;
    while (idx < len) {
      const c = text.charCodeAt(idx);
      if (c >= 0x40 && c <= 0x7e) {
        return idx + 1;
      }
      idx++;
    }
    return len;
  }
  if (second === 93) {
    // OSC: ESC ] ... BEL or ST
    let idx = start + 2;
    while (idx < len) {
      const c = text.charCodeAt(idx);
      if (c === 7) {
        return idx + 1;
      }
      if (c === 27 && idx + 1 < len && text.charCodeAt(idx + 1) === 92) {
        return idx + 2;
      }
      idx++;
    }
    return len;
  }
  return start;
}

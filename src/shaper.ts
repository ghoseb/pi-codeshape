import {
  findClosingBacktick,
  isAsciiAlpha,
  isAsciiDigit,
  isAsciiUpper,
  isAsciiWhitespace,
  matchInlineLatex,
  matchMarkdownImage,
  matchMarkdownLink,
  renderedProseWidth,
} from "./inline.js";
import { ABBREVIATIONS, classifyClauseTrigger, isSoftBreakWord } from "./words.js";

export type LayoutMode = "codeshape" | "calm" | "clauses" | "plain" | "off";

export const DEFAULT_TARGET_WIDTH = 56;
const SPACES_PER_INDENT = 2;
const MAX_SUBORDINATE_DEPTH = 2;
const MIN_SUBORD_PREFIX_COLS = 14;
const MIN_COORD_PREFIX_COLS = 24;
const MIN_REMAINING_COLS = 14;
const MIN_PUNCT_PREFIX_COLS = 18;
const MIN_PUNCT_REMAINING_COLS = 12;
const MIN_TRAILING_SEGMENT_COLS = 10;
const MIN_PARENTHETICAL_INNER_COLS = 14;
const SOFT_BREAK_LOOKBACK = 3;

export interface ProseToken {
  readonly text: string;
  readonly isAtomic: boolean;
}

export interface ShapedProseRow {
  readonly indentCols: number;
  readonly text: string;
  readonly kind: "prose" | "parenthetical";
  readonly sentenceStart: boolean;
}

export function usesCodeShapeIndent(layout: LayoutMode): boolean {
  return layout === "codeshape" || layout === "calm";
}

export function usesSemanticColors(layout: LayoutMode): boolean {
  return layout === "codeshape";
}

export function tokenizeProse(text: string): Array<ProseToken> {
  const tokens: Array<ProseToken> = [];
  const len = text.length;
  let index = 0;

  while (index < len) {
    while (index < len && isAsciiWhitespace(text.charCodeAt(index))) {
      index++;
    }
    if (index >= len) {
      break;
    }

    const start = index;
    let atomic = false;

    while (index < len && !isAsciiWhitespace(text.charCodeAt(index))) {
      const code = text.charCodeAt(index);

      if (code === 96) {
        const closeEnd = findClosingBacktick(text, index);
        if (closeEnd !== null) {
          atomic = true;
          index = closeEnd;
          continue;
        }
      }

      if (code === 36 || code === 92) {
        const latexEnd = matchInlineLatex(text, index);
        if (latexEnd !== null) {
          atomic = true;
          index = latexEnd;
          continue;
        }
      }

      if (code === 33 && index + 1 < len && text.charCodeAt(index + 1) === 91) {
        const img = matchMarkdownImage(text, index);
        if (img !== null) {
          atomic = true;
          index = img.end;
          continue;
        }
      }

      if (code === 91) {
        const link = matchMarkdownLink(text, index);
        if (link !== null) {
          atomic = true;
          index = link.end;
          continue;
        }
      }

      index++;
    }

    tokens.push({
      text: text.slice(start, index),
      isAtomic: atomic,
    });
  }

  return tokens;
}

function isClosingAscii(code: number): boolean {
  return (
    code === 34 ||
    code === 39 ||
    code === 41 ||
    code === 93 ||
    code === 42 ||
    code === 95 ||
    code === 126
  );
}

function endsWithSentencePunctuation(word: string): boolean {
  let end = word.length;
  while (end > 0) {
    const code = word.charCodeAt(end - 1);
    if (isClosingAscii(code) || code === 0x20_1d || code === 0x20_19) {
      end--;
    } else {
      break;
    }
  }
  if (end === 0) {
    return false;
  }
  const last = word.charCodeAt(end - 1);
  return last === 46 || last === 33 || last === 63 || last === 0x20_26;
}

function startsSentenceToken(word: string): boolean {
  let start = 0;
  while (start < word.length) {
    const code = word.charCodeAt(start);
    if (
      code === 34 ||
      code === 39 ||
      code === 40 ||
      code === 91 ||
      code === 42 ||
      code === 95 ||
      code === 126 ||
      code === 0x20_1c ||
      code === 0x20_18
    ) {
      start++;
    } else {
      break;
    }
  }
  if (start >= word.length) {
    return false;
  }
  const first = word.charCodeAt(start);
  return isAsciiUpper(first) || isAsciiDigit(first);
}

function isAbbreviationOrInitial(word: string): boolean {
  if (word.length < 2 || word.charCodeAt(word.length - 1) !== 46) {
    return false;
  }
  const stem = word.slice(0, -1);
  if (stem.length === 1 && isAsciiUpper(stem.charCodeAt(0))) {
    return true;
  }
  if (stem.length <= 16 && ABBREVIATIONS.has(stem.toLowerCase())) {
    return true;
  }
  return false;
}

function isSentenceBoundary(word: string, nextWord: string): boolean {
  if (!endsWithSentencePunctuation(word)) {
    return false;
  }
  if (isAbbreviationOrInitial(word)) {
    return false;
  }
  return startsSentenceToken(nextWord);
}

export function splitSentences(paragraph: string): Array<string> {
  const tokens = tokenizeProse(paragraph);
  if (tokens.length === 0) {
    return [];
  }

  const result: Array<string> = [];
  let parts: Array<string> = [];

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token === undefined) {
      continue;
    }
    parts.push(token.text);

    if (i + 1 >= tokens.length) {
      continue;
    }
    if (token.isAtomic) {
      continue;
    }

    const nextToken = tokens[i + 1];
    if (nextToken !== undefined && isSentenceBoundary(token.text, nextToken.text)) {
      result.push(parts.join(" "));
      parts = [];
    }
  }

  if (parts.length > 0) {
    result.push(parts.join(" "));
  }

  return result;
}

interface SentenceChunk {
  text: string;
  readonly isParenthetical: boolean;
}

interface Span {
  readonly start: number;
  readonly end: number;
}

function isInlineDelimCode(code: number): boolean {
  return code === 42 || code === 95 || code === 126;
}

function isTrailingPunctuationCode(code: number): boolean {
  return code === 46 || code === 44 || code === 59 || code === 58 || code === 33 || code === 63;
}

function isOnlyTrailingPunctuationOrDelim(text: string): boolean {
  if (text.length === 0) {
    return false;
  }
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (!isTrailingPunctuationCode(code) && !isInlineDelimCode(code)) {
      return false;
    }
  }
  return true;
}

function trimAsciiSpaces(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && (text.charCodeAt(start) === 32 || text.charCodeAt(start) === 9)) {
    start++;
  }
  while (end > start && (text.charCodeAt(end - 1) === 32 || text.charCodeAt(end - 1) === 9)) {
    end--;
  }
  return text.slice(start, end);
}

export function splitParentheticalChunks(sentence: string): Array<SentenceChunk> {
  const stack: Array<number> = [];
  const pairs: Array<Span> = [];
  const len = sentence.length;
  let index = 0;

  while (index < len) {
    const code = sentence.charCodeAt(index);

    if (code === 96) {
      const closeEnd = findClosingBacktick(sentence, index);
      if (closeEnd !== null) {
        index = closeEnd;
        continue;
      }
    }

    if (code === 36 || code === 92) {
      const latexEnd = matchInlineLatex(sentence, index);
      if (latexEnd !== null) {
        index = latexEnd;
        continue;
      }
    }

    if (code === 91) {
      const link = matchMarkdownLink(sentence, index);
      if (link !== null) {
        index = link.end;
        continue;
      }
    }

    if (index === 0 || isAsciiWhitespace(sentence.charCodeAt(index - 1))) {
      let tokenEnd = index;
      while (tokenEnd < len && !isAsciiWhitespace(sentence.charCodeAt(tokenEnd))) {
        tokenEnd++;
      }
      if (sentence.slice(index, tokenEnd).includes("://")) {
        index = tokenEnd;
        continue;
      }
    }

    if (code === 40) {
      stack.push(index);
    } else if (code === 41 && stack.length > 0) {
      const open = stack.pop();
      if (open !== undefined) {
        pairs.push({ start: open, end: index + 1 });
      }
    }
    index++;
  }

  if (pairs.length === 0) {
    const trimmed = trimAsciiSpaces(sentence);
    return trimmed.length > 0 ? [{ text: trimmed, isParenthetical: false }] : [];
  }

  pairs.sort((a, b) => a.start - b.start);

  const outer: Array<Span> = [];
  for (const pair of pairs) {
    const prev = outer.at(-1);
    if (prev === undefined || pair.start >= prev.end) {
      outer.push(pair);
    }
  }

  const result: Array<SentenceChunk> = [];
  let last = 0;

  for (const pair of outer) {
    const innerCols = renderedProseWidth(sentence.slice(pair.start + 1, pair.end - 1));
    if (innerCols < MIN_PARENTHETICAL_INNER_COLS) {
      continue;
    }

    // Keep emphasis delimiters glued directly before `(` on the parenthetical chunk
    // (e.g. `**(long parenthetical)**`) instead of stranding them on the preceding chunk.
    let chunkStart = pair.start;
    let leadDelim = pair.start;
    while (leadDelim > last && isInlineDelimCode(sentence.charCodeAt(leadDelim - 1))) {
      leadDelim--;
    }
    if (
      leadDelim < pair.start &&
      (leadDelim === last || isAsciiWhitespace(sentence.charCodeAt(leadDelim - 1)))
    ) {
      chunkStart = leadDelim;
    }

    const before = trimAsciiSpaces(sentence.slice(last, chunkStart));
    if (before.length > 0) {
      result.push({ text: before, isParenthetical: false });
    }

    let punctEnd = pair.end;
    while (punctEnd < len && isTrailingPunctuationCode(sentence.charCodeAt(punctEnd))) {
      punctEnd++;
    }

    // Also absorb glued closing emphasis delimiters + trailing punctuation after `)`
    // (e.g. `(detail):**` or `(detail)**:`) when they end at whitespace or end-of-sentence.
    let gluedEnd = punctEnd;
    while (
      gluedEnd < len &&
      (isTrailingPunctuationCode(sentence.charCodeAt(gluedEnd)) ||
        isInlineDelimCode(sentence.charCodeAt(gluedEnd)))
    ) {
      gluedEnd++;
    }
    const chunkEnd =
      gluedEnd > punctEnd && (gluedEnd === len || isAsciiWhitespace(sentence.charCodeAt(gluedEnd)))
        ? gluedEnd
        : punctEnd;

    result.push({ text: sentence.slice(chunkStart, chunkEnd), isParenthetical: true });
    last = chunkEnd;
  }

  const tail = trimAsciiSpaces(sentence.slice(last));
  if (tail.length > 0) {
    const prev = result.at(-1);
    if (prev !== undefined && isOnlyTrailingPunctuationOrDelim(tail)) {
      prev.text = `${prev.text}${tail}`;
    } else {
      result.push({ text: tail, isParenthetical: false });
    }
  }

  return result;
}

interface ClauseSegment {
  text: string;
  readonly depth: number;
}

function isStandaloneDash(word: string): boolean {
  return word === "—" || word === "–";
}

function endsWithClausePunctuation(word: string): boolean {
  if (word.length === 0) {
    return false;
  }
  const last = word.charCodeAt(word.length - 1);
  return last === 44 || last === 59 || last === 58 || last === 0x20_14 || last === 0x20_13;
}

function clauseDepthAfterConnector(
  word: string,
  depth: number,
  prefixCols: number,
  remainingCols: number,
): number | null {
  if (remainingCols < MIN_REMAINING_COLS) {
    return null;
  }
  const trigger = classifyClauseTrigger(word);
  if (trigger === null) {
    return null;
  }
  const minPrefix = trigger === "coord" ? MIN_COORD_PREFIX_COLS : MIN_SUBORD_PREFIX_COLS;
  if (prefixCols < minPrefix) {
    return null;
  }
  return trigger === "subord" ? Math.min(depth + 1, MAX_SUBORDINATE_DEPTH) : 1;
}

export function splitClauses(text: string): Array<ClauseSegment> {
  const tokens = tokenizeProse(text);
  if (tokens.length === 0) {
    return [];
  }

  const segments: Array<ClauseSegment> = [];
  let parts: Array<string> = [];

  const totalCols = renderedProseWidth(text);
  let currentCols = 0;
  let consumedCols = 0;
  let depth = 0;

  for (const token of tokens) {
    const remainingCols = Math.max(0, totalCols - consumedCols);
    if (parts.length > 0 && !token.isAtomic) {
      const nextDepth = clauseDepthAfterConnector(token.text, depth, currentCols, remainingCols);
      if (nextDepth !== null) {
        segments.push({ text: parts.join(" "), depth });
        parts = [];
        depth = nextDepth;
        currentCols = 0;
      }
    }

    const trailingDash = parts.length > 0 && isStandaloneDash(token.text);
    parts.push(trailingDash ? "—" : token.text);

    const tokenCols = renderedProseWidth(token.text) + 1;
    currentCols += tokenCols;
    consumedCols += tokenCols;

    const afterCols = Math.max(0, totalCols - consumedCols);
    const breakAfterPunctuation =
      !token.isAtomic &&
      endsWithClausePunctuation(token.text) &&
      currentCols >= MIN_PUNCT_PREFIX_COLS &&
      afterCols >= MIN_PUNCT_REMAINING_COLS;

    if (trailingDash || breakAfterPunctuation) {
      segments.push({ text: parts.join(" "), depth });
      parts = [];
      depth = Math.max(depth, 1);
      currentCols = 0;
    }
  }

  if (parts.length > 0) {
    segments.push({ text: parts.join(" "), depth });
  }

  for (let i = segments.length - 1; i >= 1; i--) {
    const seg = segments[i];
    const prev = segments[i - 1];
    if (
      seg !== undefined &&
      prev !== undefined &&
      renderedProseWidth(seg.text) < MIN_TRAILING_SEGMENT_COLS
    ) {
      prev.text = `${prev.text} ${seg.text}`;
      segments.splice(i, 1);
    }
  }

  return segments;
}

function clampedIndentCols(depth: number, targetWidth: number): number {
  const desired = depth * SPACES_PER_INDENT;
  if (targetWidth <= 4) {
    return 0;
  }
  return Math.min(desired, targetWidth - 4);
}

function findSoftCutIndex(tokens: ReadonlyArray<ProseToken>, start: number, end: number): number {
  const count = end - start;
  const minRel = count > SOFT_BREAK_LOOKBACK ? count - SOFT_BREAK_LOOKBACK : 1;
  for (let rel = count - 1; rel >= minRel; rel--) {
    const tok = tokens[start + rel];
    if (tok !== undefined && !tok.isAtomic && isSoftBreakWord(tok.text)) {
      return start + rel;
    }
  }
  return end;
}

function joinTokenRange(tokens: ReadonlyArray<ProseToken>, start: number, end: number): string {
  if (end <= start) {
    return "";
  }
  if (end === start + 1) {
    return tokens[start]?.text ?? "";
  }
  let out = tokens[start]?.text ?? "";
  for (let i = start + 1; i < end; i++) {
    out += ` ${tokens[i]?.text ?? ""}`;
  }
  return out;
}

/**
 * Wraps prose tokens into lines respecting `firstWidth` (line 0) and `restWidth` (lines 1+),
 * using precomputed token widths (O(N)) and soft-break lookback before prepositions/particles.
 */
export function wrapTextWithWidths(
  text: string,
  firstWidth: number,
  restWidth: number,
): Array<string> {
  if (renderedProseWidth(text) <= firstWidth) {
    return [text];
  }

  const tokens = tokenizeProse(text);
  if (tokens.length === 0) {
    return [text];
  }

  const widths: Array<number> = new Array<number>(tokens.length);
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    widths[i] = tok !== undefined ? renderedProseWidth(tok.text) : 0;
  }

  const lines: Array<string> = [];
  let lineStart = 0;
  let pendingWidth = 0;

  for (let index = 0; index < tokens.length; index++) {
    const tokWidth = widths[index] ?? 0;
    const limit = lines.length === 0 ? firstWidth : restWidth;

    if (index > lineStart && pendingWidth + 1 + tokWidth > limit) {
      const cut = findSoftCutIndex(tokens, lineStart, index);
      lines.push(joinTokenRange(tokens, lineStart, cut));
      lineStart = cut;

      // Recompute pending width for the small carried-over suffix (<= SOFT_BREAK_LOOKBACK)
      pendingWidth = 0;
      for (let j = lineStart; j < index; j++) {
        if (j > lineStart) {
          pendingWidth += 1;
        }
        pendingWidth += widths[j] ?? 0;
      }
    }

    if (index > lineStart) {
      pendingWidth += 1;
    }
    pendingWidth += tokWidth;
  }

  if (lineStart < tokens.length) {
    lines.push(joinTokenRange(tokens, lineStart, tokens.length));
  }

  return lines;
}

function hasMarkdownLinkOrImage(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 33 && i + 1 < text.length && text.charCodeAt(i + 1) === 91) {
      if (matchMarkdownImage(text, i) !== null) {
        return true;
      }
    }
    if (code === 91) {
      if (matchMarkdownLink(text, i) !== null) {
        return true;
      }
    }
  }
  return false;
}

function trimTokenWrappers(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && "([{<'\"`*_~".includes(text.charAt(start))) {
    start++;
  }
  while (end > start && ")]}>'\"`*_~.,;:!?".includes(text.charAt(end - 1))) {
    end--;
  }
  return text.slice(start, end);
}

function hasPathSeparatorBetweenChars(text: string, sep: string): boolean {
  const idx = text.indexOf(sep);
  return idx > 0 && idx + 1 < text.length;
}

export function isUnbreakableToken(text: string): boolean {
  if (text.length === 0) {
    return false;
  }
  if (text.includes("://") || text.includes("mailto:")) {
    return true;
  }
  if (hasMarkdownLinkOrImage(text)) {
    return true;
  }

  const core = trimTokenWrappers(text);
  if (core.length === 0) {
    return false;
  }
  if (core.toLowerCase().startsWith("www.")) {
    return true;
  }
  if (
    core.startsWith("/") ||
    core.startsWith("~/") ||
    core.startsWith("./") ||
    core.startsWith("../")
  ) {
    return core.length > 1;
  }
  if (
    core.length >= 3 &&
    isAsciiAlpha(core.charCodeAt(0)) &&
    core.charCodeAt(1) === 58 &&
    (core.charCodeAt(2) === 92 || core.charCodeAt(2) === 47)
  ) {
    return true;
  }
  if (hasPathSeparatorBetweenChars(core, "/") || hasPathSeparatorBetweenChars(core, "\\")) {
    return true;
  }
  return false;
}

function appendClampedRow(
  out: Array<ShapedProseRow>,
  segment: string,
  indentCols: number,
  viewportWidth: number,
  kind: "prose" | "parenthetical",
  sentenceStart: boolean,
): void {
  const safeViewport = Math.max(viewportWidth, 1);
  const segWidth = renderedProseWidth(segment);
  const fittedIndent =
    indentCols + segWidth <= safeViewport
      ? indentCols
      : Math.min(indentCols, Math.max(0, safeViewport - segWidth));

  out.push({
    indentCols: fittedIndent,
    text: segment,
    kind,
    sentenceStart,
  });
}

function appendWrappedClause(
  out: Array<ShapedProseRow>,
  text: string,
  depth: number,
  viewportWidth: number,
  targetWidth: number,
  isSentenceStart: boolean,
  indentWraps: boolean,
): void {
  const firstIndent = clampedIndentCols(depth, targetWidth);
  const contDepth = indentWraps ? Math.min(depth + 1, MAX_SUBORDINATE_DEPTH + 1) : depth;
  const contIndent = clampedIndentCols(contDepth, targetWidth);
  const firstWidth = Math.max(targetWidth - firstIndent, 1);
  const contWidth = Math.max(targetWidth - contIndent, 1);

  const wrapped = wrapTextWithWidths(text, firstWidth, contWidth);
  for (let i = 0; i < wrapped.length; i++) {
    const segment = wrapped[i];
    if (segment === undefined) {
      continue;
    }
    const lineIndent = i === 0 ? firstIndent : contIndent;
    appendClampedRow(out, segment, lineIndent, viewportWidth, "prose", isSentenceStart && i === 0);
  }
}

function appendWrappedParenthetical(
  out: Array<ShapedProseRow>,
  text: string,
  depth: number,
  viewportWidth: number,
  targetWidth: number,
): void {
  const indentCols = clampedIndentCols(depth, targetWidth);
  const bodyWidth = Math.max(targetWidth - indentCols, 1);
  const wrapped = wrapTextWithWidths(text, bodyWidth, bodyWidth);
  for (const segment of wrapped) {
    appendClampedRow(out, segment, indentCols, viewportWidth, "parenthetical", false);
  }
}

/**
 * Shapes a single logical prose paragraph (with soft newlines already collapsed to spaces)
 * into indented rows according to `layout`, `viewportWidth`, and `targetWidth`.
 */
export function shapeProseParagraph(
  paragraph: string,
  viewportWidth: number,
  targetWidth: number,
  layout: LayoutMode,
): Array<ShapedProseRow> {
  const safeViewport = Math.max(viewportWidth, 1);
  const effectiveTarget = Math.max(1, Math.min(targetWidth, safeViewport));
  const out: Array<ShapedProseRow> = [];

  if (layout === "plain" || layout === "off") {
    const wrapped = wrapTextWithWidths(paragraph, effectiveTarget, effectiveTarget);
    for (let i = 0; i < wrapped.length; i++) {
      const seg = wrapped[i];
      if (seg === undefined) {
        continue;
      }
      appendClampedRow(out, seg, 0, safeViewport, "prose", i === 0);
    }
    return out;
  }

  const indentEnabled = usesCodeShapeIndent(layout);
  const sentences = splitSentences(paragraph);

  for (const sentence of sentences) {
    if (renderedProseWidth(sentence) <= effectiveTarget) {
      appendClampedRow(out, sentence, 0, safeViewport, "prose", true);
      continue;
    }

    const chunks = splitParentheticalChunks(sentence);
    let firstSegment = true;
    let lastDepth = 0;

    for (const chunk of chunks) {
      if (chunk.isParenthetical) {
        const depth = indentEnabled ? Math.min(lastDepth + 1, MAX_SUBORDINATE_DEPTH) : 0;
        appendWrappedParenthetical(out, chunk.text, depth, safeViewport, effectiveTarget);
        continue;
      }

      const segments = splitClauses(chunk.text);
      for (const segment of segments) {
        const depth = indentEnabled ? (firstSegment ? 0 : Math.max(1, segment.depth)) : 0;
        appendWrappedClause(
          out,
          segment.text,
          depth,
          safeViewport,
          effectiveTarget,
          firstSegment,
          indentEnabled,
        );
        lastDepth = depth;
        firstSegment = false;
      }
    }
  }

  return out;
}

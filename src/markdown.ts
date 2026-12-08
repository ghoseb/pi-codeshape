import { Marked } from "@earendil-works/pi-tui";
import type { Token, Tokens } from "@earendil-works/pi-tui";
import { completedPrefixLen } from "./block-stream.js";
import { DEFAULT_PALETTE, highlightProseLine } from "./highlight.js";
import type { SemanticPalette } from "./highlight.js";
import { balanceInlineBodies } from "./inline-balance.js";
import { findClosingBacktick } from "./inline.js";
import { DEFAULT_TARGET_WIDTH, shapeProseParagraph, usesSemanticColors } from "./shaper.js";
import type { LayoutMode, ShapedProseRow } from "./shaper.js";

export type StreamingMode = "blocks" | "end-only" | "live";

export interface TransformOptions {
  readonly layout: LayoutMode;
  readonly targetWidth?: number;
  readonly availableWidth: number;
  readonly isStreaming?: boolean;
  readonly streamingMode?: StreamingMode;
  readonly palette?: SemanticPalette;
  readonly blockCache?: Map<string, string>;
}

const NBSP = "\u00A0";
const MAX_BLOCK_CACHE_ENTRIES = 512;

const blockLexer = new Marked();

function getLru(cache: Map<string, string>, key: string): string | undefined {
  const hit = cache.get(key);
  if (hit !== undefined) {
    cache.delete(key);
    cache.set(key, hit);
  }
  return hit;
}

function setLru(cache: Map<string, string>, key: string, value: string): void {
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= MAX_BLOCK_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) {
      cache.delete(oldest);
    }
  }
  cache.set(key, value);
}

function isPureInlineCodeLine(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed.length < 2 || trimmed.charCodeAt(0) !== 96) {
    return false;
  }
  const closeEnd = findClosingBacktick(trimmed, 0);
  return closeEnd === trimmed.length;
}

function isBlockLatexParagraph(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.startsWith("$$") || trimmed.startsWith(String.raw`\[`)) {
    return true;
  }
  return false;
}

/**
 * Splits a paragraph's text into hard-break-separated logical segments (`  \n` or `\\\n`),
 * joining soft line breaks within each segment into single spaces.
 */
function splitHardBreakSegments(text: string): Array<string> {
  const rawLines = text.split("\n");
  const segments: Array<string> = [];
  let current: Array<string> = [];

  for (let i = 0; i < rawLines.length; i++) {
    const rawLine = rawLines[i] ?? "";
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    const isLast = i === rawLines.length - 1;
    const hasTrailingSpaces = !isLast && line.endsWith("  ");
    const hasTrailingBackslash = !isLast && !hasTrailingSpaces && line.endsWith("\\");

    const cleaned = hasTrailingSpaces
      ? line.trimEnd()
      : hasTrailingBackslash
        ? line.slice(0, -1)
        : line;

    const trimmed = cleaned.trim();
    if (trimmed.length > 0) {
      current.push(trimmed);
    }

    if (hasTrailingSpaces || hasTrailingBackslash) {
      segments.push(current.join(" "));
      current = [];
    }
  }

  if (current.length > 0) {
    segments.push(current.join(" "));
  }

  return segments;
}

function formatShapedRows(
  rows: ReadonlyArray<ShapedProseRow>,
  layout: LayoutMode,
  palette: SemanticPalette,
  continuationPrefix: string,
): string {
  if (rows.length === 0) {
    return "";
  }

  const balanced = balanceInlineBodies(rows.map((r) => r.text));
  const colorize = usesSemanticColors(layout);
  const formatted: Array<string> = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const body = balanced[i] ?? "";
    if (row === undefined || body.length === 0) {
      continue;
    }

    const styledBody = colorize
      ? highlightProseLine(body, row.sentenceStart, palette, row.kind)
      : body;
    const clauseIndent = row.indentCols > 0 ? NBSP.repeat(row.indentCols) : "";
    const linePrefix = formatted.length === 0 ? "" : continuationPrefix;
    formatted.push(`${linePrefix}${clauseIndent}${styledBody}`);
  }

  return formatted.join("  \n");
}

function shapeProseText(
  text: string,
  viewportWidth: number,
  targetWidth: number,
  layout: LayoutMode,
  palette: SemanticPalette,
  continuationPrefix: string,
): string {
  if (isBlockLatexParagraph(text)) {
    return text;
  }

  const segments = splitHardBreakSegments(text);
  if (segments.length === 0) {
    return text;
  }

  // Preserve Pi's pre-rendered Mermaid blocks or lines made purely of inline code
  if (segments.every((seg) => isPureInlineCodeLine(seg))) {
    return text;
  }

  const outSegments: Array<string> = [];
  for (let s = 0; s < segments.length; s++) {
    const segment = segments[s] ?? "";
    if (segment.length === 0 || isPureInlineCodeLine(segment)) {
      const prefix = s === 0 ? "" : continuationPrefix;
      outSegments.push(`${prefix}${segment}`);
      continue;
    }

    const rows = shapeProseParagraph(segment, viewportWidth, targetWidth, layout);
    const shaped = formatShapedRows(rows, layout, palette, continuationPrefix);
    outSegments.push(s === 0 ? shaped : `${continuationPrefix}${shaped}`);
  }

  return outSegments.join("  \n");
}

function extractTrailingWhitespace(raw: string, body: string): string {
  const idx = raw.indexOf(body);
  if (idx < 0) {
    let trailing = "";
    for (let i = raw.length - 1; i >= 0; i--) {
      const c = raw.charCodeAt(i);
      if (c === 10 || c === 13) {
        trailing = raw.charAt(i) + trailing;
      } else {
        break;
      }
    }
    return trailing;
  }
  return raw.slice(idx + body.length);
}

function transformParagraphToken(
  token: Tokens.Paragraph,
  availableWidth: number,
  targetWidth: number,
  layout: LayoutMode,
  palette: SemanticPalette,
): string {
  const leadingMatch = /^([ \t]*)/.exec(token.raw);
  const leading = leadingMatch?.[1] ?? "";
  const trailing = extractTrailingWhitespace(token.raw, token.text);
  const shaped = shapeProseText(token.text, availableWidth, targetWidth, layout, palette, "");
  return `${leading}${shaped}${trailing}`;
}

function parseListItemHeader(raw: string): {
  readonly leadingIndent: string;
  readonly marker: string;
  readonly bodyOffset: number;
} | null {
  const match = /^([ \t]*)((?:[-+*]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)/.exec(raw);
  if (match === null) {
    return null;
  }
  const leadingIndent = match[1] ?? "";
  const marker = match[2] ?? "";
  return {
    leadingIndent,
    marker,
    bodyOffset: leadingIndent.length + marker.length,
  };
}

function indentBlockLines(block: string, prefix: string): string {
  if (prefix.length === 0) {
    return block;
  }
  const lines = block.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (line.length > 0) {
      lines[i] = `${prefix}${line}`;
    }
  }
  return lines.join("\n");
}

function transformListItem(
  item: Tokens.ListItem,
  depth: number,
  availableWidth: number,
  targetWidth: number,
  layout: LayoutMode,
  palette: SemanticPalette,
): string {
  const header = parseListItemHeader(item.raw);
  if (header === null) {
    return item.raw;
  }

  // Pi's Markdown renders each nesting depth with 4-space indent + marker width
  const renderedPrefixWidth = depth * 4 + header.marker.length;
  const itemViewportWidth = Math.max(1, availableWidth - renderedPrefixWidth);
  const contIndent = " ".repeat(header.leadingIndent.length + header.marker.length);

  // Extract trailing newlines from the list item raw string
  let rawEnd = item.raw.length;
  while (
    rawEnd > 0 &&
    (item.raw.charCodeAt(rawEnd - 1) === 10 || item.raw.charCodeAt(rawEnd - 1) === 13)
  ) {
    rawEnd--;
  }
  const trailingNewlines = item.raw.slice(rawEnd);

  const itemTokens = item.tokens;
  if (itemTokens.length === 0) {
    return item.raw;
  }

  const renderedParts: Array<string> = [];
  let isFirstBlock = true;

  for (let i = 0; i < itemTokens.length; i++) {
    const child = itemTokens[i];
    if (child === undefined) {
      continue;
    }

    if (child.type === "checkbox") {
      // Already captured in `header.marker`
      continue;
    }

    if (child.type === "text" || child.type === "paragraph") {
      const proseText = "text" in child && typeof child.text === "string" ? child.text : child.raw;
      const shaped = shapeProseText(
        proseText,
        itemViewportWidth,
        targetWidth,
        layout,
        palette,
        contIndent,
      );
      if (isFirstBlock) {
        renderedParts.push(`${header.leadingIndent}${header.marker}${shaped}`);
      } else {
        renderedParts.push(`${contIndent}${shaped}`);
      }
      isFirstBlock = false;
      continue;
    }

    if (isListToken(child)) {
      const nested = transformListToken(
        child,
        depth + 1,
        availableWidth,
        targetWidth,
        layout,
        palette,
      );
      const trimmedNested = nested.replace(/\n+$/, "");
      if (isFirstBlock) {
        renderedParts.push(
          `${header.leadingIndent}${header.marker}\n${indentBlockLines(trimmedNested, contIndent)}`,
        );
      } else {
        renderedParts.push(indentBlockLines(trimmedNested, contIndent));
      }
      isFirstBlock = false;
      continue;
    }

    if (child.type === "space") {
      // Blank line between loose item blocks
      renderedParts.push("");
      continue;
    }

    // Pass code blocks, blockquotes, tables, headings inside list items through intact
    const rawChild = child.raw.replace(/\n+$/, "");
    if (isFirstBlock) {
      renderedParts.push(`${header.leadingIndent}${header.marker}${rawChild}`);
    } else {
      renderedParts.push(indentBlockLines(rawChild, contIndent));
    }
    isFirstBlock = false;
  }

  return `${renderedParts.join("\n")}${trailingNewlines}`;
}

function transformListToken(
  token: Tokens.List,
  depth: number,
  availableWidth: number,
  targetWidth: number,
  layout: LayoutMode,
  palette: SemanticPalette,
): string {
  const parts: Array<string> = [];
  for (const item of token.items) {
    parts.push(transformListItem(item, depth, availableWidth, targetWidth, layout, palette));
  }
  const combined = parts.join("");
  // Preserve any trailing blank lines from the original list raw slice
  const rawTrailing = /\n+$/.exec(token.raw)?.[0] ?? "";
  const combinedTrailing = /\n+$/.exec(combined)?.[0] ?? "";
  if (rawTrailing.length > combinedTrailing.length) {
    return combined + rawTrailing.slice(combinedTrailing.length);
  }
  return combined;
}

function isParagraphToken(token: Token): token is Tokens.Paragraph {
  return token.type === "paragraph" && "text" in token && typeof token.text === "string";
}

function isListToken(token: Token): token is Tokens.List {
  return token.type === "list" && "items" in token && Array.isArray(token.items);
}

function transformTopLevelToken(
  token: Token,
  availableWidth: number,
  targetWidth: number,
  layout: LayoutMode,
  palette: SemanticPalette,
  blockCache?: Map<string, string>,
  cacheKeyPrefix?: string,
): string {
  const isParagraph = isParagraphToken(token);
  const isList = !isParagraph && isListToken(token);
  if (!isParagraph && !isList) {
    return token.raw;
  }

  const cacheKey =
    blockCache !== undefined && cacheKeyPrefix !== undefined
      ? `${cacheKeyPrefix}\0${token.raw}`
      : undefined;
  if (blockCache !== undefined && cacheKey !== undefined) {
    const cached = getLru(blockCache, cacheKey);
    if (cached !== undefined) {
      return cached;
    }
  }

  const transformed = isParagraph
    ? transformParagraphToken(token, availableWidth, targetWidth, layout, palette)
    : transformListToken(token, 0, availableWidth, targetWidth, layout, palette);

  if (blockCache !== undefined && cacheKey !== undefined) {
    setLru(blockCache, cacheKey, transformed);
  }

  return transformed;
}

function transformCompleteMarkdown(
  markdown: string,
  availableWidth: number,
  targetWidth: number,
  layout: LayoutMode,
  palette: SemanticPalette,
  blockCache?: Map<string, string>,
): string {
  if (markdown.length === 0) {
    return markdown;
  }

  const tokens = blockLexer.lexer(markdown);
  if (tokens.length === 0) {
    return markdown;
  }

  const cacheKeyPrefix =
    blockCache !== undefined
      ? `${layout}|${targetWidth}|${availableWidth}|${usesSemanticColors(layout) ? palette.fingerprint : ""}`
      : undefined;

  let out = "";
  for (const token of tokens) {
    out += transformTopLevelToken(
      token,
      availableWidth,
      targetWidth,
      layout,
      palette,
      blockCache,
      cacheKeyPrefix,
    );
  }
  return out;
}

/**
 * Transforms Markdown for display in Pi's Markdown component according to CodeShape rules.
 * Pure, synchronous, and streaming-safe.
 */
export function transformMarkdown(markdown: string, options: TransformOptions): string {
  const {
    layout,
    availableWidth,
    targetWidth = DEFAULT_TARGET_WIDTH,
    isStreaming = false,
    streamingMode = "blocks",
    palette = DEFAULT_PALETTE,
    blockCache,
  } = options;

  if (layout === "off" || layout === "plain" || markdown.length === 0) {
    return markdown;
  }

  const safeWidth = Math.max(1, Math.floor(availableWidth));
  const safeTarget = Math.max(1, Math.floor(targetWidth));

  if (isStreaming) {
    if (streamingMode === "end-only") {
      return markdown;
    }
    if (streamingMode === "blocks") {
      const prefixLen = completedPrefixLen(markdown);
      if (prefixLen === 0) {
        return markdown;
      }
      const stablePrefix = markdown.slice(0, prefixLen);
      const pendingTail = markdown.slice(prefixLen);
      return (
        transformCompleteMarkdown(
          stablePrefix,
          safeWidth,
          safeTarget,
          layout,
          palette,
          blockCache,
        ) + pendingTail
      );
    }
  }

  return transformCompleteMarkdown(markdown, safeWidth, safeTarget, layout, palette, blockCache);
}

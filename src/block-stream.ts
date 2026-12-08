import { isAsciiDigit } from "./inline.js";

interface Fence {
  readonly charCode: number;
  readonly len: number;
}

type BlockKind = "none" | "paragraph" | "list" | "table" | "blockquote";

function trimRightCr(line: string): string {
  return line.endsWith("\r") ? line.slice(0, -1) : line;
}

function trimAsciiSpacesTabs(line: string): string {
  let start = 0;
  let end = line.length;
  while (start < end && (line.charCodeAt(start) === 32 || line.charCodeAt(start) === 9)) {
    start++;
  }
  while (end > start && (line.charCodeAt(end - 1) === 32 || line.charCodeAt(end - 1) === 9)) {
    end--;
  }
  return line.slice(start, end);
}

function parseFenceHeader(trimmed: string): Fence | null {
  if (trimmed.length < 3) {
    return null;
  }
  const ch = trimmed.charCodeAt(0);
  if (ch !== 96 && ch !== 126) {
    return null;
  }

  let count = 0;
  while (count < trimmed.length && trimmed.charCodeAt(count) === ch) {
    count++;
  }
  if (count < 3) {
    return null;
  }

  if (ch === 96 && trimmed.indexOf("`", count) !== -1) {
    return null;
  }

  return { charCode: ch, len: count };
}

function isClosingFence(trimmed: string, fence: Fence): boolean {
  if (trimmed.length < fence.len) {
    return false;
  }
  let count = 0;
  while (count < trimmed.length && trimmed.charCodeAt(count) === fence.charCode) {
    count++;
  }
  if (count < fence.len) {
    return false;
  }
  return trimAsciiSpacesTabs(trimmed.slice(count)).length === 0;
}

function isHeadingLine(trimmed: string): boolean {
  let hashes = 0;
  while (hashes < trimmed.length && hashes < 6 && trimmed.charCodeAt(hashes) === 35) {
    hashes++;
  }
  if (hashes === 0 || hashes >= trimmed.length) {
    return false;
  }
  const next = trimmed.charCodeAt(hashes);
  return next === 32 || next === 9;
}

function isHorizontalRule(trimmed: string): boolean {
  if (trimmed.length < 3) {
    return false;
  }
  const marker = trimmed.charCodeAt(0);
  if (marker !== 45 && marker !== 42 && marker !== 95) {
    return false;
  }
  let count = 0;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed.charCodeAt(i);
    if (ch === marker) {
      count++;
    } else if (ch !== 32 && ch !== 9) {
      return false;
    }
  }
  return count >= 3;
}

function isTableLine(trimmed: string): boolean {
  return (
    trimmed.length >= 3 &&
    trimmed.charCodeAt(0) === 124 &&
    trimmed.charCodeAt(trimmed.length - 1) === 124
  );
}

function isBlockquoteLine(line: string): boolean {
  let indent = 0;
  while (indent < line.length && indent < 3 && line.charCodeAt(indent) === 32) {
    indent++;
  }
  return indent < line.length && line.charCodeAt(indent) === 62;
}

function isListItemLine(line: string): boolean {
  let indent = 0;
  while (indent < line.length && line.charCodeAt(indent) === 32) {
    indent++;
  }
  if (line.length - indent < 2) {
    return false;
  }
  const first = line.charCodeAt(indent);
  const second = line.charCodeAt(indent + 1);
  if ((first === 45 || first === 42 || first === 43) && second === 32) {
    return true;
  }

  let digits = 0;
  while (indent + digits < line.length && isAsciiDigit(line.charCodeAt(indent + digits))) {
    digits++;
  }
  if (digits === 0 || indent + digits + 1 >= line.length) {
    return false;
  }
  const punct = line.charCodeAt(indent + digits);
  return (punct === 46 || punct === 41) && line.charCodeAt(indent + digits + 1) === 32;
}

/**
 * Returns the length of the leading prefix of `text` that consists solely of completed
 * Markdown blocks. While streaming, shaping only `text.slice(0, completedPrefixLen(text))`
 * keeps earlier blocks stable and avoids reflow jitter as tokens arrive.
 */
export function completedPrefixLen(text: string): number {
  let fence: Fence | null = null;
  let activeBlock: BlockKind = "none";
  let committedEnd = 0;
  let cursor = 0;

  while (cursor < text.length) {
    const nlIndex = text.indexOf("\n", cursor);
    if (nlIndex === -1) {
      break;
    }

    const lineStart = cursor;
    const lineEnd = nlIndex + 1;
    cursor = lineEnd;

    const rawLine = trimRightCr(text.slice(lineStart, nlIndex));
    const trimmed = trimAsciiSpacesTabs(rawLine);

    if (fence !== null) {
      if (isClosingFence(trimmed, fence)) {
        fence = null;
        activeBlock = "none";
        committedEnd = lineEnd;
      }
      continue;
    }

    if (trimmed.length === 0) {
      if (activeBlock !== "none") {
        committedEnd = lineEnd;
        activeBlock = "none";
      }
      continue;
    }

    const openFence = parseFenceHeader(trimmed);
    if (openFence !== null) {
      if (activeBlock !== "none") {
        committedEnd = lineStart;
        activeBlock = "none";
      }
      fence = openFence;
      continue;
    }

    if (isHeadingLine(trimmed) || isHorizontalRule(trimmed)) {
      committedEnd = lineEnd;
      activeBlock = "none";
      continue;
    }

    if (isTableLine(trimmed)) {
      if (activeBlock !== "none" && activeBlock !== "table") {
        committedEnd = lineStart;
      }
      activeBlock = "table";
      continue;
    }

    if (isBlockquoteLine(rawLine)) {
      if (activeBlock !== "none" && activeBlock !== "blockquote") {
        committedEnd = lineStart;
      }
      activeBlock = "blockquote";
      continue;
    }

    if (isListItemLine(rawLine)) {
      if (activeBlock !== "none") {
        committedEnd = lineStart;
      }
      activeBlock = "list";
      continue;
    }

    if (activeBlock === "table" || activeBlock === "blockquote") {
      committedEnd = lineStart;
      activeBlock = "paragraph";
      continue;
    }

    if (activeBlock === "none") {
      activeBlock = "paragraph";
    }
  }

  return committedEnd;
}

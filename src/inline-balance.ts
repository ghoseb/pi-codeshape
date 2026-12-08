import {
  findClosingBacktick,
  isAsciiWhitespace,
  isCodeIdentChar,
  matchAutolink,
  matchEmphasisSpan,
  matchInlineLatex,
  matchMarkdownImage,
  matchMarkdownLink,
} from "./inline.js";

const INLINE_DELIMS: ReadonlyArray<string> = ["***", "___", "**", "__", "~~", "*", "_"];

function isUnderscoreDelim(delim: string): boolean {
  return delim.length > 0 && delim.charCodeAt(0) === 95;
}

function isOpeningDelimAt(body: string, idx: number, delim: string): boolean {
  if (!body.startsWith(delim, idx)) {
    return false;
  }
  const delimChar = delim.charCodeAt(0);
  if (idx > 0 && body.charCodeAt(idx - 1) === delimChar) {
    return false;
  }
  const after = idx + delim.length;
  if (after >= body.length || isAsciiWhitespace(body.charCodeAt(after))) {
    return false;
  }
  if (body.charCodeAt(after) === delimChar) {
    return false;
  }
  if (isUnderscoreDelim(delim) && idx > 0 && isCodeIdentChar(body.charCodeAt(idx - 1))) {
    return false;
  }
  return true;
}

function isClosingDelimAt(
  body: string,
  idx: number,
  delim: string,
  allowAtStart: boolean,
): boolean {
  if (!body.startsWith(delim, idx)) {
    return false;
  }
  const delimChar = delim.charCodeAt(0);
  if (idx > 0 && body.charCodeAt(idx - 1) === delimChar) {
    return false;
  }
  const after = idx + delim.length;
  if (after < body.length && body.charCodeAt(after) === delimChar) {
    return false;
  }
  if (idx === 0) {
    if (!allowAtStart) {
      return false;
    }
    if (after < body.length && isCodeIdentChar(body.charCodeAt(after))) {
      return false;
    }
  } else if (isAsciiWhitespace(body.charCodeAt(idx - 1))) {
    return false;
  }
  if (isUnderscoreDelim(delim) && after < body.length && isCodeIdentChar(body.charCodeAt(after))) {
    return false;
  }
  return true;
}

function skipNonEmphasisToken(body: string, idx: number): number | null {
  const code = body.charCodeAt(idx);
  if (code === 92 && idx + 1 < body.length) {
    const latexEnd = matchInlineLatex(body, idx);
    if (latexEnd !== null) {
      return latexEnd;
    }
    return idx + 2;
  }
  if (code === 36) {
    const latexEnd = matchInlineLatex(body, idx);
    if (latexEnd !== null) {
      return latexEnd;
    }
  }
  if (code === 96) {
    const closeEnd = findClosingBacktick(body, idx);
    if (closeEnd !== null) {
      return closeEnd;
    }
  }
  if (code === 33 && idx + 1 < body.length && body.charCodeAt(idx + 1) === 91) {
    const img = matchMarkdownImage(body, idx);
    if (img !== null) {
      return img.end;
    }
  }
  if (code === 91) {
    const link = matchMarkdownLink(body, idx);
    if (link !== null) {
      return link.end;
    }
  }
  if (code === 60) {
    const auto = matchAutolink(body, idx);
    if (auto !== null) {
      return auto.end;
    }
  }
  return null;
}

function hasClosingDelimInLaterBodies(
  bodies: ReadonlyArray<string>,
  startRow: number,
  delim: string,
): boolean {
  for (let r = startRow; r < bodies.length; r++) {
    const body = bodies[r];
    if (body === undefined) {
      continue;
    }
    let idx = 0;
    while (idx < body.length) {
      const skipped = skipNonEmphasisToken(body, idx);
      if (skipped !== null) {
        idx = skipped;
        continue;
      }
      const sameLine = matchEmphasisSpan(body, idx);
      if (sameLine !== null) {
        idx = sameLine.nextIndex;
        continue;
      }
      if (isClosingDelimAt(body, idx, delim, true)) {
        return true;
      }
      idx++;
    }
  }
  return false;
}

/**
 * Re-balances inline emphasis delimiters (`***`, `___`, `**`, `__`, `~~`, `*`, `_`)
 * that CodeShape split across multiple shaped rows so every row renders valid inline
 * Markdown independently without dangling delimiters.
 */
export function balanceInlineBodies(bodies: ReadonlyArray<string>): Array<string> {
  if (bodies.length <= 1) {
    return [...bodies];
  }

  const result: Array<string> = new Array<string>(bodies.length);
  let openDelim: string | null = null;

  for (let r = 0; r < bodies.length; r++) {
    let body = bodies[r] ?? "";
    let hadOpen = openDelim;

    let idx = 0;
    while (idx < body.length) {
      const skipped = skipNonEmphasisToken(body, idx);
      if (skipped !== null) {
        idx = skipped;
        continue;
      }
      if (openDelim !== null) {
        if (isClosingDelimAt(body, idx, openDelim, true)) {
          if (idx === 0 && hadOpen === openDelim) {
            // Closing delimiter landed at column 0 of a continuation row:
            // the previous row already closed the span, so drop the redundant
            // leading delimiter instead of emitting empty emphasis (`****`).
            body = body.slice(openDelim.length);
            hadOpen = null;
            openDelim = null;
            continue;
          }
          idx += openDelim.length;
          openDelim = null;
          continue;
        }
        idx++;
        continue;
      }
      const sameLine = matchEmphasisSpan(body, idx);
      if (sameLine !== null) {
        idx = sameLine.nextIndex;
        continue;
      }
      let opened = false;
      for (const delim of INLINE_DELIMS) {
        if (
          isOpeningDelimAt(body, idx, delim) &&
          hasClosingDelimInLaterBodies(bodies, r + 1, delim)
        ) {
          openDelim = delim;
          idx += delim.length;
          opened = true;
          break;
        }
      }
      if (!opened) {
        idx++;
      }
    }

    if (hadOpen !== null || openDelim !== null) {
      result[r] = `${hadOpen ?? ""}${body}${openDelim ?? ""}`;
    } else {
      result[r] = body;
    }
  }

  return result;
}

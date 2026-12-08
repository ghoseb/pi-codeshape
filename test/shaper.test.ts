import { describe, expect, it } from "vitest";
import { balanceInlineBodies } from "../src/inline-balance.js";
import { renderedProseWidth } from "../src/inline.js";
import {
  shapeProseParagraph,
  splitClauses,
  splitParentheticalChunks,
  splitSentences,
  tokenizeProse,
} from "../src/shaper.js";

function renderPlainRows(
  paragraph: string,
  width: number,
  layout: "codeshape" | "calm" | "clauses" | "plain",
): Array<string> {
  const rows = shapeProseParagraph(paragraph, width, width, layout);
  return rows.map((row) => `${" ".repeat(row.indentCols)}${row.text}`);
}

describe("shaper", () => {
  it("shapes classic subordinate clauses with cascading indentation in codeshape and calm modes", () => {
    const input =
      "The agent records the command before it starts the shell because replay needs the original decision.";

    const shaped = renderPlainRows(input, 56, "codeshape");
    expect(shaped).toEqual([
      "The agent records the command",
      "  before it starts the shell",
      "    because replay needs the original decision.",
    ]);

    const calm = renderPlainRows(input, 56, "calm");
    expect(calm).toEqual(shaped);

    const clauses = renderPlainRows(input, 56, "clauses");
    expect(clauses).toEqual([
      "The agent records the command",
      "before it starts the shell",
      "because replay needs the original decision.",
    ]);

    const plain = renderPlainRows(input, 56, "plain");
    expect(plain.length).toBe(2);
    expect(plain[0]?.startsWith("The agent records")).toBe(true);
    expect(plain[1]?.startsWith("  ")).toBe(false);
  });

  it("keeps short sentences on a single line when they fit within target width", () => {
    const rows = renderPlainRows("Short sentence because it fits.", 56, "codeshape");
    expect(rows).toEqual(["Short sentence because it fits."]);
  });

  it("respects abbreviations and single-letter initials during sentence splitting", () => {
    const text = "Dr. J. Smith tested e.g. the API in the U.S. market. Next sentence starts here.";
    expect(splitSentences(text)).toEqual([
      "Dr. J. Smith tested e.g. the API in the U.S. market.",
      "Next sentence starts here.",
    ]);
  });

  it("keeps inline code, links, images, and inline LaTeX atomic", () => {
    const tokens = tokenizeProse(
      "Use `foo bar baz` with [a multi word link](https://example.com) and $a + b = c$ today.",
    );
    expect(tokens.map((t) => t.text)).toEqual([
      "Use",
      "`foo bar baz`",
      "with",
      "[a multi word link](https://example.com)",
      "and",
      "$a + b = c$",
      "today.",
    ]);
    expect(tokens[1]?.isAtomic).toBe(true);
    expect(tokens[3]?.isAtomic).toBe(true);
    expect(tokens[5]?.isAtomic).toBe(true);
  });

  it("does not misclassify currency pairs as inline LaTeX", () => {
    const tokens = tokenizeProse("Prices range from $10 to $20 per month.");
    expect(tokens.map((t) => t.text)).toEqual([
      "Prices",
      "range",
      "from",
      "$10",
      "to",
      "$20",
      "per",
      "month.",
    ]);
  });

  it("extracts long parentheticals onto indented rows while leaving short ones inline", () => {
    const shortChunks = splitParentheticalChunks("Use the cache (fast) for repeated reads.");
    expect(shortChunks).toEqual([
      { text: "Use the cache (fast) for repeated reads.", isParenthetical: false },
    ]);

    const longChunks = splitParentheticalChunks(
      "Use the cache (which avoids re-shaping completed blocks), then return the result.",
    );
    expect(longChunks).toEqual([
      { text: "Use the cache", isParenthetical: false },
      { text: "(which avoids re-shaping completed blocks),", isParenthetical: true },
      { text: "then return the result.", isParenthetical: false },
    ]);

    const rows = shapeProseParagraph(
      "Use the cache (which avoids re-shaping completed blocks), then return the result.",
      56,
      56,
      "codeshape",
    );
    expect(rows.some((r) => r.kind === "parenthetical" && r.indentCols === 2)).toBe(true);
  });

  it("ignores parentheses inside inline code, links, and bare URLs", () => {
    const s =
      "Call `render(width, padding, options)` or visit https://en.wikipedia.org/wiki/Rust_(programming_language) now.";
    const chunks = splitParentheticalChunks(s);
    expect(chunks.every((c) => !c.isParenthetical)).toBe(true);
  });

  it("merges short trailing clause stubs back into the previous clause", () => {
    const segments = splitClauses(
      "The streaming cache stabilizes completed blocks cleanly, and it stays fast.",
    );
    for (const seg of segments) {
      expect(renderedProseWidth(seg.text)).toBeGreaterThanOrEqual(10);
    }
  });

  it("uses soft-break lookback before prepositions when wrapping long clauses", () => {
    const rows = renderPlainRows(
      "This single clause writes diagnostic telemetry snapshots to the local cache directory without breaking words.",
      56,
      "codeshape",
    );
    expect(rows.length).toBeGreaterThan(1);
    expect(
      rows[1]?.trimStart().startsWith("to ") || rows[1]?.trimStart().startsWith("without "),
    ).toBe(true);
  });

  it("measures renderedProseWidth accurately for Markdown delimiters, CJK, and emoji", () => {
    expect(renderedProseWidth("**bold** and `code`")).toBe("bold and code".length);
    expect(renderedProseWidth("[click here](https://example.com/very/long/path)")).toBe(
      "click here".length,
    );
    expect(renderedProseWidth("日本語")).toBe(6);
    expect(renderedProseWidth("🚀")).toBe(2);
  });

  it("handles very narrow viewports without crashing or negative widths", () => {
    const rows = shapeProseParagraph(
      "The agent records the command before it starts the shell.",
      12,
      56,
      "codeshape",
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.indentCols).toBeGreaterThanOrEqual(0);
    }
  });

  it("keeps closing and leading emphasis delimiters attached to parenthetical chunks", () => {
    const trailingBold = splitParentheticalChunks(
      "**Fix — Live DM Thread Mirror (1 Slack DM thread per Board thread):**",
    );
    expect(trailingBold).toEqual([
      { text: "**Fix — Live DM Thread Mirror", isParenthetical: false },
      { text: "(1 Slack DM thread per Board thread):**", isParenthetical: true },
    ]);

    const wrappedParen = splitParentheticalChunks(
      "Fix — **(1 Slack DM thread per Board thread)** and more details here.",
    );
    expect(wrappedParen).toEqual([
      { text: "Fix —", isParenthetical: false },
      { text: "**(1 Slack DM thread per Board thread)**", isParenthetical: true },
      { text: "and more details here.", isParenthetical: false },
    ]);

    const onlyWrappedParen = splitParentheticalChunks("**(1 Slack DM thread per Board thread):**");
    expect(onlyWrappedParen).toEqual([
      { text: "**(1 Slack DM thread per Board thread):**", isParenthetical: true },
    ]);
  });

  it("balances multi-row emphasis without slicing ** into * or emitting stray delimiters", () => {
    expect(
      balanceInlineBodies([
        "**Fix —",
        "Live DM Thread Mirror",
        "(1 Slack DM thread per Board thread):**",
      ]),
    ).toEqual([
      "**Fix —**",
      "**Live DM Thread Mirror**",
      "**(1 Slack DM thread per Board thread):**",
    ]);

    expect(balanceInlineBodies(["**Hello", "**"])).toEqual(["**Hello**", ""]);
    expect(balanceInlineBodies(["**Hello", "**, and more"])).toEqual(["**Hello**", ", and more"]);
  });
});

import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { describe, expect, it } from "vitest";
import { DEFAULT_PALETTE, highlightProseLine } from "../src/highlight.js";
import type { SemanticPalette } from "../src/highlight.js";
import { balanceInlineBodies } from "../src/inline-balance.js";

describe("balanceInlineBodies", () => {
  it("closes and reopens bold, italic, and strikethrough spans split across rows", () => {
    expect(
      balanceInlineBodies(["This has **bold spanning", "across two lines** cleanly."]),
    ).toEqual(["This has **bold spanning**", "**across two lines** cleanly."]);

    expect(balanceInlineBodies(["Start ~~deleted", "middle", "end~~ here."])).toEqual([
      "Start ~~deleted~~",
      "~~middle~~",
      "~~end~~ here.",
    ]);
  });

  it("ignores underscores inside identifiers, inline code, links, and LaTeX", () => {
    const rows = ["Check `foo_bar` and my_var_name and [a_b](https://x.io/a_b) and $x_1 + x_2$."];
    expect(balanceInlineBodies(rows)).toEqual(rows);
  });

  it("leaves already balanced single-line emphasis untouched", () => {
    const rows = ["First **bold** line", "Second *italic* line"];
    expect(balanceInlineBodies(rows)).toEqual(rows);
  });
});

describe("highlightProseLine", () => {
  it("highlights connectors, negations, strings, numbers, acronyms, proper nouns, and punctuation", () => {
    const line = 'Alice never sends "secret" payloads when API latency exceeds $42.5k in Tokyo.';
    const highlighted = highlightProseLine(line, true, DEFAULT_PALETTE);

    // Stripping ANSI preserves exact source text
    expect(stripTerminalSequences(highlighted)).toBe(line);

    // Sentence-start proper noun "Alice" is NOT entity-colored; mid-sentence "Tokyo" & acronym "API" ARE
    expect(highlighted.startsWith("Alice ")).toBe(true);
    expect(highlighted).toContain(`${DEFAULT_PALETTE.negation}never${DEFAULT_PALETTE.restoreFg}`);
    expect(highlighted).toContain(`${DEFAULT_PALETTE.string}"secret"${DEFAULT_PALETTE.restoreFg}`);
    expect(highlighted).toContain(`${DEFAULT_PALETTE.keyword}when${DEFAULT_PALETTE.restoreFg}`);
    expect(highlighted).toContain(`${DEFAULT_PALETTE.entity}API${DEFAULT_PALETTE.restoreFg}`);
    expect(highlighted).toContain(`${DEFAULT_PALETTE.number}$42.5k${DEFAULT_PALETTE.restoreFg}`);
    expect(highlighted).toContain(`${DEFAULT_PALETTE.entity}Tokyo${DEFAULT_PALETTE.restoreFg}`);
  });

  it("leaves inline code, links, reference links, images, autolinks, bare URLs, HTML comments, and LaTeX untouched", () => {
    const line =
      "Use `never and 42` with [not a link](https://example.com/42) and [ref link][1] <!-- never --> and $x + 1 = 2$ at https://example.org/test in 42ms.";
    const highlighted = highlightProseLine(line, true, DEFAULT_PALETTE);

    expect(highlighted).toContain("`never and 42`");
    expect(highlighted).toContain("[not a link](https://example.com/42)");
    expect(highlighted).toContain("[ref link][1]");
    expect(highlighted).toContain("<!-- never -->");
    expect(highlighted).toContain("$x + 1 = 2$");
    expect(highlighted).toContain("https://example.org/test");
    expect(highlighted).toContain(`${DEFAULT_PALETTE.number}42ms${DEFAULT_PALETTE.restoreFg}`);
    expect(stripTerminalSequences(highlighted)).toBe(line);
  });

  it("keeps Markdown emphasis delimiters outside ANSI codes", () => {
    const line = "It **never** fails and *always* runs.";
    const highlighted = highlightProseLine(line, true, DEFAULT_PALETTE);

    expect(highlighted).toContain(
      `**${DEFAULT_PALETTE.negation}never${DEFAULT_PALETTE.restoreFg}**`,
    );
    expect(stripTerminalSequences(highlighted)).toBe(line);
  });

  it("restores custom surface foreground ANSI instead of resetting to terminal default", () => {
    const customFg = "\u001b[38;2;200;200;200m";
    const palette: SemanticPalette = {
      ...DEFAULT_PALETTE,
      restoreFg: customFg,
    };
    const highlighted = highlightProseLine("This never fails.", true, palette);
    expect(highlighted).toContain(`${palette.negation}never${customFg}`);
    expect(highlighted).not.toContain("\u001b[39m");
  });

  it("mutes parenthetical prose while keeping inline code intact", () => {
    const line = "(which avoids re-shaping `blocks` repeatedly)";
    const highlighted = highlightProseLine(line, false, DEFAULT_PALETTE, "parenthetical");
    expect(highlighted).toContain("`blocks`");
    expect(highlighted).toContain(DEFAULT_PALETTE.muted);
    expect(stripTerminalSequences(highlighted)).toBe(line);
  });
});

import { describe, expect, it } from "vitest";
import { completedPrefixLen } from "../src/block-stream.js";

describe("completedPrefixLen", () => {
  it("holds incomplete paragraphs until a blank line completes the block", () => {
    expect(completedPrefixLen("The agent logs")).toBe(0);
    expect(completedPrefixLen("The agent logs\nbefore running")).toBe(0);
    expect(completedPrefixLen("The agent logs\nbefore running\n")).toBe(0);

    const twoParagraphs = "First paragraph.\n\nSecond paragraph still streaming";
    const len = completedPrefixLen(twoParagraphs);
    expect(twoParagraphs.slice(0, len)).toBe("First paragraph.\n\n");
  });

  it("emits headings and horizontal rules immediately on newline", () => {
    expect(completedPrefixLen("## Plan")).toBe(0);
    const headingDone = "## Plan\nStarting";
    expect(headingDone.slice(0, completedPrefixLen(headingDone))).toBe("## Plan\n");

    const hrDone = "---\nNext";
    expect(hrDone.slice(0, completedPrefixLen(hrDone))).toBe("---\n");
  });

  it("holds fenced code blocks across internal blank lines until closed", () => {
    const openCode = "Intro line.\n```ts\nconst a = 1;\n\nconst b = 2;\n";
    expect(openCode.slice(0, completedPrefixLen(openCode))).toBe("Intro line.\n");

    const closedCode = "Intro line.\n```ts\nconst a = 1;\n\nconst b = 2;\n```\nTrailing";
    expect(closedCode.slice(0, completedPrefixLen(closedCode))).toBe(
      "Intro line.\n```ts\nconst a = 1;\n\nconst b = 2;\n```\n",
    );

    const tildeFence = "~~~sh\necho hi\n\necho bye\n~~~\nAfter";
    expect(tildeFence.slice(0, completedPrefixLen(tildeFence))).toBe(
      "~~~sh\necho hi\n\necho bye\n~~~\n",
    );
  });

  it("commits list items, tables, and blockquotes at clean boundaries", () => {
    const listMid = "- first item\n  continued\n- second item";
    expect(completedPrefixLen(listMid)).toBe(0);

    const listNext = "- first item\n  continued\n- second item\n";
    expect(listNext.slice(0, completedPrefixLen(listNext))).toBe("- first item\n  continued\n");

    const tableThenProse = "| a | b |\n| - | - |\n| 1 | 2 |\nSummary line\n";
    expect(tableThenProse.slice(0, completedPrefixLen(tableThenProse))).toBe(
      "| a | b |\n| - | - |\n| 1 | 2 |\n",
    );

    const quoteThenProse = "> quoted line\n> second quote\nFollow up\n";
    expect(quoteThenProse.slice(0, completedPrefixLen(quoteThenProse))).toBe(
      "> quoted line\n> second quote\n",
    );
  });

  it("is monotonically non-decreasing across every single character prefix", () => {
    const doc = [
      "# Heading",
      "",
      "The agent records the command before it starts the shell, because replay needs the original decision.",
      "",
      "- first list item with detail",
      "- second list item with detail",
      "",
      "```ts",
      "function add(a: number, b: number) {",
      "",
      "  return a + b;",
      "}",
      "```",
      "",
      "| col1 | col2 |",
      "| ---- | ---- |",
      "| foo  | bar  |",
      "",
      "> A blockquote line",
      "> continued here",
      "",
      "Final paragraph.",
      "",
      "",
    ].join("\n");

    let prev = 0;
    for (let i = 0; i <= doc.length; i++) {
      const cur = completedPrefixLen(doc.slice(0, i));
      expect(cur).toBeGreaterThanOrEqual(prev);
      expect(cur).toBeLessThanOrEqual(i);
      prev = cur;
    }
    expect(prev).toBe(doc.length);
  });
});

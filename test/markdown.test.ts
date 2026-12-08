import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Markdown, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import type { MarkdownTheme } from "@earendil-works/pi-tui";
import { describe, expect, it } from "vitest";
import { createDefaultConfig, loadConfig, saveConfig } from "../src/config.js";
import { createCodeShapeRuntime } from "../src/index.js";
import { transformMarkdown } from "../src/markdown.js";

const TEST_MD_THEME: MarkdownTheme = {
  heading: (s) => `\u001b[36m${s}\u001b[39m`,
  link: (s) => `\u001b[34m${s}\u001b[39m`,
  linkUrl: (s) => `\u001b[90m${s}\u001b[39m`,
  code: (s) => `\u001b[33m${s}\u001b[39m`,
  codeBlock: (s) => s,
  codeBlockBorder: (s) => s,
  quote: (s) => `\u001b[90m${s}\u001b[39m`,
  quoteBorder: (s) => `\u001b[90m${s}\u001b[39m`,
  hr: (s) => s,
  listBullet: (s) => `\u001b[36m${s}\u001b[39m`,
  bold: (s) => `\u001b[1m${s}\u001b[22m`,
  italic: (s) => `\u001b[3m${s}\u001b[23m`,
  strikethrough: (s) => `\u001b[9m${s}\u001b[29m`,
  underline: (s) => `\u001b[4m${s}\u001b[24m`,
};

function renderWithPiMarkdown(
  source: string,
  width: number,
  layout: "codeshape" | "calm" | "clauses" | "plain" = "codeshape",
): ReadonlyArray<string> {
  const md = new Markdown(source, 1, 0, TEST_MD_THEME, undefined, {
    transform: (input, availableWidth) =>
      transformMarkdown(input, {
        layout,
        availableWidth,
      }),
  });
  return md.render(width);
}

describe("transformMarkdown + Pi Markdown integration", () => {
  it("renders shaped prose through Pi Markdown with visible indentation and fits every width", () => {
    const source =
      "The agent records the command before it starts the shell because replay needs the original decision.";

    for (const width of [32, 56, 80, 120]) {
      const lines = renderWithPiMarkdown(source, width, "codeshape");
      expect(lines.length).toBeGreaterThanOrEqual(3);
      for (const line of lines) {
        expect(visibleWidth(line)).toBeLessThanOrEqual(width);
      }
    }

    const plainLines = renderWithPiMarkdown(source, 80, "codeshape").map((l) =>
      stripTerminalSequences(l).replaceAll("\u00A0", " ").trimEnd(),
    );
    expect(plainLines).toEqual([
      " The agent records the command",
      "   before it starts the shell",
      "     because replay needs the original decision.",
    ]);
  });

  it("preserves fenced code blocks, tables, blockquotes, headings, and horizontal rules verbatim", () => {
    const doc = [
      "# Overview",
      "",
      "The agent records the command before it starts the shell, because replay needs the original decision.",
      "",
      "```ts",
      "const because = 'not shaped';",
      "function run(x: number) {",
      "  return x + 1;",
      "}",
      "```",
      "",
      "| Key | Value |",
      "| --- | ----- |",
      "| mode | codeshape |",
      "",
      "> Quoted prose stays untouched because blockquotes already use italic styling.",
      "",
      "---",
    ].join("\n");

    const transformed = transformMarkdown(doc, {
      layout: "codeshape",
      availableWidth: 80,
    });

    expect(transformed).toContain(
      "```ts\nconst because = 'not shaped';\nfunction run(x: number) {\n  return x + 1;\n}\n```",
    );
    expect(transformed).toContain("| Key | Value |\n| --- | ----- |\n| mode | codeshape |");
    expect(transformed).toContain(
      "> Quoted prose stays untouched because blockquotes already use italic styling.",
    );
    expect(transformed).toContain("# Overview");
    expect(transformed).toContain("---");

    const rendered = renderWithPiMarkdown(doc, 80, "codeshape");
    for (const line of rendered) {
      expect(visibleWidth(line)).toBeLessThanOrEqual(80);
    }
  });

  it("shapes bullet, ordered, nested, loose, and task lists without breaking structure", () => {
    const doc = [
      "- [ ] First task item records the command before it starts the shell, because replay needs the original decision.",
      "- [x] Second completed task item.",
      "  - Nested child item stays aligned even when it breaks across clauses because the indent matches.",
      "",
      "1. Loose paragraph one before it continues to the next clause, because spacing matters.",
      "",
      "   Loose paragraph two inside item one.",
      "",
      "   ```js",
      "   console.log(1);",
      "   ```",
    ].join("\n");

    const transformed = transformMarkdown(doc, {
      layout: "codeshape",
      availableWidth: 80,
    });

    // Must not duplicate task checkbox
    expect(transformed).not.toContain("[ ] [ ]");
    expect(transformed).not.toContain("[x] [x]");
    expect(transformed).toContain("console.log(1);");

    const rendered = renderWithPiMarkdown(doc, 80, "codeshape");
    const stripped = rendered.map((l) => stripTerminalSequences(l));
    expect(stripped.some((l) => l.includes("- [ ] First task item"))).toBe(true);
    expect(stripped.some((l) => l.includes("- [x] Second completed task item."))).toBe(true);
    expect(stripped.some((l) => l.includes("console.log(1);"))).toBe(true);
    for (const line of rendered) {
      expect(visibleWidth(line)).toBeLessThanOrEqual(80);
    }
  });

  it("balances multi-line bold/italic/strikethrough spans so no raw delimiters leak into Pi Markdown", () => {
    const doc =
      "The agent **records the entire command before it starts the shell, because replay needs** the original decision.";
    const rendered = renderWithPiMarkdown(doc, 80, "codeshape");
    const stripped = rendered.map((l) => stripTerminalSequences(l)).join("\n");
    expect(stripped).not.toContain("**");
    // Every bold segment should be wrapped with ANSI bold (\x1b[1m)
    const joinedRaw = rendered.join("\n");
    expect(joinedRaw).toContain("\u001b[1m");
  });

  it("passes through pre-rendered Mermaid diagram blocks and block LaTeX untouched", () => {
    const mermaidOutput = "`┌───┐`  \n`│ A │`  \n`└───┘`\n";
    expect(
      transformMarkdown(mermaidOutput, {
        layout: "codeshape",
        availableWidth: 80,
      }),
    ).toBe(mermaidOutput);

    const latexBlock = "$$\n\\int_0^\\infty e^{-x^2} dx = \\frac{\\sqrt{\\pi}}{2}\n$$\n";
    expect(
      transformMarkdown(latexBlock, {
        layout: "codeshape",
        availableWidth: 80,
      }),
    ).toBe(latexBlock);
  });

  it("preserves reference-style links so Pi Markdown resolves link definitions", () => {
    const doc = [
      "See [the spec][1] when the API returns 42ms.",
      "",
      "[1]: https://example.com/spec",
    ].join("\n");
    const rendered = renderWithPiMarkdown(doc, 80, "codeshape");
    const rawJoined = rendered.join("\n");
    const stripped = rendered.map((l) => stripTerminalSequences(l)).join("\n");
    expect(stripped).toContain("the spec");
    expect(stripped).not.toContain("[1]");
    expect(rawJoined).toContain("\u001b[34m");
  });

  it("preserves explicit Markdown hard breaks", () => {
    const doc = "First line stays separate  \nSecond line stays separate\n";
    const rendered = renderWithPiMarkdown(doc, 80, "calm").map((l) =>
      stripTerminalSequences(l).trim(),
    );
    expect(rendered).toEqual(["First line stays separate", "Second line stays separate"]);
  });

  it("stabilizes completed blocks during block-buffered streaming", () => {
    const blockCache = new Map<string, string>();
    const p1 =
      "The agent records the command before it starts the shell, because replay needs the original decision.\n\n";
    const partial1 = `${p1}Second paragraph still`;
    const partial2 = `${p1}Second paragraph still streaming more words`;

    const out1 = transformMarkdown(partial1, {
      layout: "codeshape",
      availableWidth: 80,
      isStreaming: true,
      streamingMode: "blocks",
      blockCache,
    });
    const out2 = transformMarkdown(partial2, {
      layout: "codeshape",
      availableWidth: 80,
      isStreaming: true,
      streamingMode: "blocks",
      blockCache,
    });

    const prefix1 = out1.slice(0, out1.indexOf("Second paragraph"));
    const prefix2 = out2.slice(0, out2.indexOf("Second paragraph"));
    expect(prefix1).toBe(prefix2);
    expect(prefix1).toContain("  \n");
    expect(out2.endsWith("Second paragraph still streaming more words")).toBe(true);
  });

  it("defaults to codeshape mode on assistant messages only", () => {
    const config = createDefaultConfig();
    expect(config.layout).toBe("codeshape");
    expect([...config.surfaces]).toEqual(["assistant"]);

    const runtime = createCodeShapeRuntime(config, () => null);
    const prose =
      "The agent records the command before it starts the shell, because replay needs the original decision.";

    const assistantOut = runtime.transform(prose, {
      messageType: "assistant",
      isStreaming: false,
      availableWidth: 80,
    });
    expect(assistantOut).not.toBe(prose);
    expect(assistantOut).toContain("\u00A0");

    for (const surface of [
      "user",
      "assistant-thinking",
      "summary",
      "custom",
      "changelog",
    ] as const) {
      const out = runtime.transform(prose, {
        messageType: surface,
        isStreaming: false,
        availableWidth: 80,
      });
      expect(out).toBe(prose);
    }
  });

  it("persists and reloads config roundtrip", () => {
    const dir = mkdtempSync(join(tmpdir(), "pi-codeshape-test-"));
    try {
      const file = join(dir, "codeshape.json");
      const cfg = createDefaultConfig();
      cfg.layout = "calm";
      cfg.targetWidth = 64;
      cfg.streaming = "live";
      cfg.surfaces.add("user");
      saveConfig(cfg, file);

      const loaded = loadConfig(file);
      expect(loaded.layout).toBe("calm");
      expect(loaded.targetWidth).toBe(64);
      expect(loaded.streaming).toBe("live");
      expect([...loaded.surfaces]).toEqual(["assistant", "user"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("renders bold headings with parentheticals cleanly through Pi Markdown without stray ***", () => {
    const cases = [
      "**Fix — Live DM Thread Mirror (1 Slack DM thread per Board thread):**",
      "**Fix — Live DM Thread Mirror (1 Slack DM thread per Board thread)**:",
      "Fix — **(1 Slack DM thread per Board thread)** and more details here.",
      "**(1 Slack DM thread per Board thread):**",
      "***Fix — Live DM Thread Mirror (1 Slack DM thread per Board thread):***",
      "__Fix — Live DM Thread Mirror (1 Slack DM thread per Board thread):__",
      "~~Fix — Live DM Thread Mirror (1 Slack DM thread per Board thread):~~",
    ];

    for (const md of cases) {
      const out = transformMarkdown(md, {
        layout: "codeshape",
        availableWidth: 80,
        isStreaming: false,
      });
      const rendered = new Markdown(out, 0, 0, TEST_MD_THEME).render(80);
      const plain = rendered.map((line) => stripTerminalSequences(line).trimEnd()).join("\n");
      expect(plain).not.toContain("*");
      expect(plain).not.toContain("__");
      expect(plain).not.toContain("~~");
      expect(plain).toContain("(1 Slack DM thread per Board thread)");
    }
  });

  it("keeps CommonMark emphasis flanking intact when bold code spans touch punctuation or parentheticals", () => {
    const md = [
      "### Fixes",
      "",
      "- **`src/shaper.ts`**: Keep glued leading/trailing emphasis delimiters attached to parenthetical chunks.",
      "- **`src/inline-balance.ts`**: Enforce exact delimiter run length (see **`isOpeningDelimAt`** and _helper_ utilities).",
      "- **`test/shaper.test.ts` & `test/markdown.test.ts`**: Added unit tests (**`foo`**).",
    ].join("\n");

    const out = transformMarkdown(md, {
      layout: "codeshape",
      availableWidth: 80,
      isStreaming: false,
    });
    const rendered = new Markdown(out, 0, 0, TEST_MD_THEME).render(80);
    const plain = rendered.map((line) => stripTerminalSequences(line).trimEnd()).join("\n");
    expect(plain).not.toContain("**");
    expect(plain).not.toContain("_helper_");
    expect(plain).toContain("src/shaper.ts:");
    expect(plain).toContain("isOpeningDelimAt");
    expect(plain).toContain("(foo).");
  });
});

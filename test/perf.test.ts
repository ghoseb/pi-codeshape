import { performance } from "node:perf_hooks";
import { describe, expect, it } from "vitest";
import { createDefaultConfig } from "../src/config.js";
import { createCodeShapeRuntime } from "../src/index.js";
import { transformMarkdown } from "../src/markdown.js";

function buildRealisticAssistantResponse(paragraphs: number): string {
  const chunks: Array<string> = ["# Architecture Summary", ""];
  for (let i = 0; i < paragraphs; i++) {
    chunks.push(
      `Section ${i + 1} explains how the agent records the command before it starts the shell, because replay needs the original decision (even when the process exits with code ${i + 1} after 250ms).`,
      "",
      `- Validate \`config_${i}\` before applying updates because partial writes can corrupt state in Tokyo.`,
      `- Never skip [the migration guide](https://example.com/docs/v${i + 1}) when upgrading from $10k to $20k throughput.`,
      "",
      "```ts",
      `export const step${i} = (n: number) => n + ${i};`,
      "```",
      "",
    );
  }
  return chunks.join("\n");
}

describe("performance", () => {
  it("transforms a realistic ~4KB multi-block assistant message quickly (cold and cached)", () => {
    const doc = buildRealisticAssistantResponse(12);
    const runtime = createCodeShapeRuntime(createDefaultConfig(), () => null);
    const ctx = {
      messageType: "assistant" as const,
      isStreaming: false,
      availableWidth: 100,
    };

    const t0 = performance.now();
    const out1 = runtime.transform(doc, ctx);
    const coldMs = performance.now() - t0;

    const t1 = performance.now();
    for (let i = 0; i < 100; i++) {
      runtime.transform(doc, ctx);
    }
    const warmAvgMs = (performance.now() - t1) / 100;

    expect(out1.length).toBeGreaterThan(doc.length);
    expect(coldMs).toBeLessThan(50);
    expect(warmAvgMs).toBeLessThan(1);
  });

  it("streams 200 incremental deltas over a long message in O(1) incremental work via block cache", () => {
    const doc = buildRealisticAssistantResponse(15);
    const runtime = createCodeShapeRuntime(createDefaultConfig(), () => null);
    const step = Math.max(1, Math.floor(doc.length / 200));

    const t0 = performance.now();
    let last = "";
    for (let len = step; len <= doc.length; len += step) {
      last = runtime.transform(doc.slice(0, len), {
        messageType: "assistant",
        isStreaming: true,
        availableWidth: 96,
      });
    }
    const finalOut = runtime.transform(doc, {
      messageType: "assistant",
      isStreaming: false,
      availableWidth: 96,
    });
    const totalMs = performance.now() - t0;

    expect(last.length).toBeGreaterThan(0);
    expect(finalOut.length).toBeGreaterThan(doc.length);
    expect(totalMs).toBeLessThan(250);
  });

  it("does not stall on adversarial/pathological inputs", () => {
    const pathological = [
      "*".repeat(500) + " " + "_".repeat(500),
      "(".repeat(200) + "word ".repeat(60) + ")".repeat(200),
      "`".repeat(150) + " $" + "1".repeat(200) + " $",
      "https://example.com/" + "segment/".repeat(80),
      "word ".repeat(500),
    ].join("\n\n");

    const t0 = performance.now();
    const out = transformMarkdown(pathological, {
      layout: "codeshape",
      availableWidth: 80,
    });
    const elapsedMs = performance.now() - t0;

    expect(out.length).toBeGreaterThan(0);
    expect(elapsedMs).toBeLessThan(100);
  });
});

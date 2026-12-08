import type {
  ExtensionAPI,
  ExtensionCommandContext,
  ExtensionContext,
  MarkdownMessageType,
  MarkdownTransformContext,
  Theme,
  ThemeColor,
} from "@earendil-works/pi-coding-agent";
import type { AutocompleteItem } from "@earendil-works/pi-tui";
import {
  ALL_LAYOUT_MODES,
  ALL_STREAMING_MODES,
  ALL_SURFACES,
  MAX_TARGET_WIDTH,
  MIN_TARGET_WIDTH,
  createDefaultConfig,
  formatConfigSummary,
  loadConfig,
  parseLayoutMode,
  parseStreamingMode,
  parseSurface,
  parseTargetWidth,
  saveConfig,
} from "./config.js";
import type { CodeShapeConfig, ConfigurableSurface } from "./config.js";
import { buildSemanticPalette } from "./highlight.js";
import { transformMarkdown } from "./markdown.js";
import type { LayoutMode } from "./shaper.js";

const MAX_DOC_CACHE_ENTRIES = 128;

function getDocLru(cache: Map<string, string>, key: string): string | undefined {
  const hit = cache.get(key);
  if (hit !== undefined) {
    cache.delete(key);
    cache.set(key, hit);
  }
  return hit;
}

function setDocLru(cache: Map<string, string>, key: string, value: string): void {
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= MAX_DOC_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) {
      cache.delete(oldest);
    }
  }
  cache.set(key, value);
}

function surfaceFgToken(messageType: MarkdownMessageType): ThemeColor | undefined {
  if (messageType === "user") {
    return "userMessageText";
  }
  if (messageType === "assistant-thinking") {
    return "thinkingText";
  }
  if (messageType === "custom") {
    return "customMessageText";
  }
  return undefined;
}

function isConfigurableSurface(
  messageType: MarkdownMessageType,
): messageType is ConfigurableSurface {
  return messageType !== "changelog";
}

function effectiveLayoutForSurface(layout: LayoutMode, surface: ConfigurableSurface): LayoutMode {
  // Keep thinking blocks muted/calm even in codeshape mode so italic thinking prose stays readable
  if (surface === "assistant-thinking" && layout === "codeshape") {
    return "calm";
  }
  return layout;
}

export interface TransformerRuntime {
  readonly config: CodeShapeConfig;
  readonly transform: (markdown: string, context: MarkdownTransformContext) => string;
  readonly clearCaches: () => void;
}

export function createCodeShapeRuntime(
  config: CodeShapeConfig,
  getTheme: () => Theme | null | undefined,
): TransformerRuntime {
  const docCache = new Map<string, string>();
  const blockCache = new Map<string, string>();

  const clearCaches = (): void => {
    docCache.clear();
    blockCache.clear();
  };

  const transform = (markdown: string, context: MarkdownTransformContext): string => {
    if (config.layout === "off" || config.layout === "plain" || markdown.length === 0) {
      return markdown;
    }

    if (!isConfigurableSurface(context.messageType) || !config.surfaces.has(context.messageType)) {
      return markdown;
    }

    const effectiveLayout = effectiveLayoutForSurface(config.layout, context.messageType);
    const palette = buildSemanticPalette(getTheme(), surfaceFgToken(context.messageType));
    const width = Math.max(1, Math.floor(context.availableWidth));
    const cacheKey = `${effectiveLayout}|${config.targetWidth}|${config.streaming}|${width}|${context.isStreaming ? 1 : 0}|${effectiveLayout === "codeshape" ? palette.fingerprint : ""}\0${markdown}`;

    const cached = getDocLru(docCache, cacheKey);
    if (cached !== undefined) {
      return cached;
    }

    const shaped = transformMarkdown(markdown, {
      layout: effectiveLayout,
      targetWidth: config.targetWidth,
      availableWidth: width,
      isStreaming: context.isStreaming,
      streamingMode: config.streaming,
      palette,
      blockCache,
    });

    setDocLru(docCache, cacheKey, shaped);
    return shaped;
  };

  return { config, transform, clearCaches };
}

function applyCliFlags(pi: ExtensionAPI, config: CodeShapeConfig): void {
  const layoutFlag = pi.getFlag("codeshape-layout");
  if (typeof layoutFlag === "string") {
    const parsed = parseLayoutMode(layoutFlag);
    if (parsed !== null) {
      config.layout = parsed;
    }
  }

  const widthFlag = pi.getFlag("codeshape-width");
  if (typeof widthFlag === "string") {
    const parsed = parseTargetWidth(widthFlag);
    if (parsed !== null) {
      config.targetWidth = parsed;
    }
  }

  const streamFlag = pi.getFlag("codeshape-streaming");
  if (typeof streamFlag === "string") {
    const parsed = parseStreamingMode(streamFlag);
    if (parsed !== null) {
      config.streaming = parsed;
    }
  }
}

function updateStatus(ctx: ExtensionContext | null, config: CodeShapeConfig): void {
  if (ctx === null || !ctx.hasUI) {
    return;
  }
  if (config.layout === "off" || config.layout === "plain") {
    ctx.ui.setStatus("codeshape", undefined);
    return;
  }
  const badge = ctx.ui.theme.fg("dim", `codeshape:${config.layout}`);
  ctx.ui.setStatus("codeshape", badge);
}

function persistAndNotify(
  ctx: ExtensionCommandContext,
  config: CodeShapeConfig,
  clearCaches: () => void,
  message: string,
): void {
  clearCaches();
  try {
    saveConfig(config);
  } catch {
    // Non-fatal if config dir is read-only
  }
  updateStatus(ctx, config);
  if (ctx.hasUI) {
    ctx.ui.notify(message, "info");
  }
}

async function runInteractiveMenu(
  ctx: ExtensionCommandContext,
  config: CodeShapeConfig,
  clearCaches: () => void,
): Promise<void> {
  const choice = await ctx.ui.select(`CodeShape (${formatConfigSummary(config)})`, [
    `Layout mode (${config.layout})`,
    `Target width (${config.targetWidth} cols)`,
    `Streaming mode (${config.streaming})`,
    `Surfaces (${ALL_SURFACES.filter((s) => config.surfaces.has(s)).join(", ") || "none"})`,
    "Reset to defaults",
  ]);
  if (choice === undefined) {
    return;
  }

  if (choice.startsWith("Layout mode")) {
    const next = await ctx.ui.select(
      "Choose CodeShape layout mode",
      ALL_LAYOUT_MODES.map((m) => (m === config.layout ? `${m} (current)` : m)),
    );
    if (next === undefined) {
      return;
    }
    const mode = parseLayoutMode(next.replace(" (current)", ""));
    if (mode !== null) {
      config.layout = mode;
      persistAndNotify(
        ctx,
        config,
        clearCaches,
        `CodeShape layout set to ${mode} (applies to new/streaming/resized messages)`,
      );
    }
    return;
  }

  if (choice.startsWith("Target width")) {
    const presets = ["48", "56", "64", "72", "80", "Custom..."];
    const picked = await ctx.ui.select("Choose target prose width (columns)", presets);
    if (picked === undefined) {
      return;
    }
    let raw = picked;
    if (picked === "Custom...") {
      const entered = await ctx.ui.input(
        `Enter target width (${MIN_TARGET_WIDTH}-${MAX_TARGET_WIDTH})`,
        String(config.targetWidth),
      );
      if (entered === undefined) {
        return;
      }
      raw = entered;
    }
    const width = parseTargetWidth(raw);
    if (width === null) {
      ctx.ui.notify(
        `Invalid width "${raw}". Must be an integer between ${MIN_TARGET_WIDTH} and ${MAX_TARGET_WIDTH}.`,
        "warning",
      );
      return;
    }
    config.targetWidth = width;
    persistAndNotify(ctx, config, clearCaches, `CodeShape target width set to ${width} columns`);
    return;
  }

  if (choice.startsWith("Streaming mode")) {
    const next = await ctx.ui.select(
      "Choose streaming shaping mode",
      ALL_STREAMING_MODES.map((m) => (m === config.streaming ? `${m} (current)` : m)),
    );
    if (next === undefined) {
      return;
    }
    const mode = parseStreamingMode(next.replace(" (current)", ""));
    if (mode !== null) {
      config.streaming = mode;
      persistAndNotify(ctx, config, clearCaches, `CodeShape streaming mode set to ${mode}`);
    }
    return;
  }

  if (choice.startsWith("Surfaces")) {
    const options = ALL_SURFACES.map((s) => `${config.surfaces.has(s) ? "[on] " : "[off]"} ${s}`);
    const picked = await ctx.ui.select("Toggle a surface", options);
    if (picked === undefined) {
      return;
    }
    const surfaceName = picked.slice(6).trim();
    const surface = parseSurface(surfaceName);
    if (surface !== null) {
      if (config.surfaces.has(surface)) {
        config.surfaces.delete(surface);
      } else {
        config.surfaces.add(surface);
      }
      persistAndNotify(
        ctx,
        config,
        clearCaches,
        `CodeShape surface "${surface}" ${config.surfaces.has(surface) ? "enabled" : "disabled"}`,
      );
    }
    return;
  }

  if (choice === "Reset to defaults") {
    const defaults = createDefaultConfig();
    config.layout = defaults.layout;
    config.targetWidth = defaults.targetWidth;
    config.streaming = defaults.streaming;
    config.surfaces = defaults.surfaces;
    persistAndNotify(ctx, config, clearCaches, `CodeShape reset: ${formatConfigSummary(config)}`);
  }
}

async function handleCodeShapeCommand(
  args: string,
  ctx: ExtensionCommandContext,
  config: CodeShapeConfig,
  clearCaches: () => void,
): Promise<void> {
  const trimmed = args.trim();
  if (trimmed.length === 0) {
    if (ctx.hasUI) {
      await runInteractiveMenu(ctx, config, clearCaches);
    }
    return;
  }

  const parts = trimmed.split(/\s+/);
  const sub = (parts[0] ?? "").toLowerCase();

  if (sub === "status") {
    if (ctx.hasUI) {
      ctx.ui.notify(`CodeShape: ${formatConfigSummary(config)}`, "info");
    }
    return;
  }

  if (sub === "reset") {
    const defaults = createDefaultConfig();
    config.layout = defaults.layout;
    config.targetWidth = defaults.targetWidth;
    config.streaming = defaults.streaming;
    config.surfaces = defaults.surfaces;
    persistAndNotify(ctx, config, clearCaches, `CodeShape reset: ${formatConfigSummary(config)}`);
    return;
  }

  const directLayout = parseLayoutMode(sub);
  if (directLayout !== null) {
    config.layout = directLayout;
    persistAndNotify(
      ctx,
      config,
      clearCaches,
      `CodeShape layout set to ${directLayout} (applies to new/streaming/resized messages)`,
    );
    return;
  }

  if (sub === "width") {
    const raw = parts[1];
    if (raw === undefined) {
      if (ctx.hasUI) {
        ctx.ui.notify(`Current width: ${config.targetWidth} columns`, "info");
      }
      return;
    }
    const width = parseTargetWidth(raw);
    if (width === null) {
      if (ctx.hasUI) {
        ctx.ui.notify(
          `Invalid width "${raw}". Expected integer ${MIN_TARGET_WIDTH}-${MAX_TARGET_WIDTH}.`,
          "warning",
        );
      }
      return;
    }
    config.targetWidth = width;
    persistAndNotify(ctx, config, clearCaches, `CodeShape target width set to ${width} columns`);
    return;
  }

  if (sub === "stream" || sub === "streaming") {
    const raw = parts[1];
    if (raw === undefined) {
      if (ctx.hasUI) {
        ctx.ui.notify(`Current streaming mode: ${config.streaming}`, "info");
      }
      return;
    }
    const mode = parseStreamingMode(raw);
    if (mode === null) {
      if (ctx.hasUI) {
        ctx.ui.notify(
          `Invalid streaming mode "${raw}". Expected: ${ALL_STREAMING_MODES.join(", ")}.`,
          "warning",
        );
      }
      return;
    }
    config.streaming = mode;
    persistAndNotify(ctx, config, clearCaches, `CodeShape streaming mode set to ${mode}`);
    return;
  }

  if (sub === "surface" || sub === "surfaces") {
    const raw = parts[1];
    if (raw === undefined) {
      const enabled = ALL_SURFACES.filter((s) => config.surfaces.has(s)).join(", ") || "none";
      if (ctx.hasUI) {
        ctx.ui.notify(`Enabled surfaces: ${enabled}`, "info");
      }
      return;
    }

    if (raw.includes(",")) {
      const next = new Set<ConfigurableSurface>();
      for (const token of raw.split(",")) {
        const parsed = parseSurface(token);
        if (parsed === null) {
          if (ctx.hasUI) {
            ctx.ui.notify(
              `Unknown surface "${token}". Valid: ${ALL_SURFACES.join(", ")}.`,
              "warning",
            );
          }
          return;
        }
        next.add(parsed);
      }
      config.surfaces = next;
      persistAndNotify(
        ctx,
        config,
        clearCaches,
        `CodeShape surfaces set to: ${ALL_SURFACES.filter((s) => config.surfaces.has(s)).join(", ")}`,
      );
      return;
    }

    const surface = parseSurface(raw);
    if (surface === null) {
      if (ctx.hasUI) {
        ctx.ui.notify(`Unknown surface "${raw}". Valid: ${ALL_SURFACES.join(", ")}.`, "warning");
      }
      return;
    }

    const stateArg = parts[2]?.toLowerCase();
    if (stateArg === "on" || stateArg === "true") {
      config.surfaces.add(surface);
    } else if (stateArg === "off" || stateArg === "false") {
      config.surfaces.delete(surface);
    } else if (config.surfaces.has(surface)) {
      config.surfaces.delete(surface);
    } else {
      config.surfaces.add(surface);
    }

    persistAndNotify(
      ctx,
      config,
      clearCaches,
      `CodeShape surface "${surface}" ${config.surfaces.has(surface) ? "enabled" : "disabled"}`,
    );
    return;
  }

  if (ctx.hasUI) {
    ctx.ui.notify(
      `Usage: /codeshape [codeshape|calm|clauses|plain|off | width <n> | stream <blocks|end-only|live> | surface <name> [on|off] | status | reset]`,
      "warning",
    );
  }
}

function getCommandCompletions(prefix: string): Array<AutocompleteItem> | null {
  const lower = prefix.trimStart().toLowerCase();
  const candidates: Array<AutocompleteItem> = [
    { value: "codeshape", label: "codeshape", description: "Clause shaping + semantic colors" },
    { value: "calm", label: "calm", description: "Clause shaping without semantic colors" },
    { value: "clauses", label: "clauses", description: "Clause breaks with flat indentation" },
    { value: "plain", label: "plain", description: "Disable CodeShape formatting" },
    { value: "off", label: "off", description: "Disable CodeShape completely" },
    { value: "width ", label: "width <n>", description: "Set target prose width (default 56)" },
    { value: "stream ", label: "stream <mode>", description: "blocks | end-only | live" },
    { value: "surface ", label: "surface <name>", description: "Toggle message surface" },
    { value: "status", label: "status", description: "Show current CodeShape settings" },
    { value: "reset", label: "reset", description: "Reset to defaults" },
  ];

  if (lower.startsWith("stream ")) {
    const rest = lower.slice("stream ".length);
    return ALL_STREAMING_MODES.filter((m) => m.startsWith(rest)).map((m) => ({
      value: `stream ${m}`,
      label: `stream ${m}`,
    }));
  }

  if (lower.startsWith("surface ")) {
    const rest = lower.slice("surface ".length);
    return ALL_SURFACES.filter((s) => s.startsWith(rest)).map((s) => ({
      value: `surface ${s}`,
      label: `surface ${s}`,
    }));
  }

  const filtered = candidates.filter((item) => item.value.startsWith(lower));
  return filtered.length > 0 ? filtered : null;
}

export default function codeshapeExtension(pi: ExtensionAPI): void {
  const config = loadConfig();
  let activeCtx: ExtensionContext | null = null;

  pi.registerFlag("codeshape-layout", {
    description: "CodeShape layout mode (codeshape, calm, clauses, plain, off)",
    type: "string",
  });
  pi.registerFlag("codeshape-width", {
    description: `CodeShape target prose width (${MIN_TARGET_WIDTH}-${MAX_TARGET_WIDTH})`,
    type: "string",
  });
  pi.registerFlag("codeshape-streaming", {
    description: "CodeShape streaming mode (blocks, end-only, live)",
    type: "string",
  });

  const runtime = createCodeShapeRuntime(config, () => activeCtx?.ui.theme);

  pi.registerMarkdownTransformer(runtime.transform, {
    messageTypes: ALL_SURFACES,
  });

  pi.on("session_start", (_event, ctx) => {
    activeCtx = ctx;
    applyCliFlags(pi, config);
    runtime.clearCaches();
    updateStatus(ctx, config);
  });

  pi.on("session_shutdown", () => {
    runtime.clearCaches();
    activeCtx = null;
  });

  pi.registerCommand("codeshape", {
    description: "Configure CodeShape prose shaping (layout, width, streaming, surfaces)",
    getArgumentCompletions: getCommandCompletions,
    handler: async (args, ctx) => {
      activeCtx = ctx;
      await handleCodeShapeCommand(args, ctx, config, runtime.clearCaches);
    },
  });
}

export { DEFAULT_TARGET_WIDTH, type LayoutMode, shapeProseParagraph } from "./shaper.js";
export { type StreamingMode, type TransformOptions, transformMarkdown } from "./markdown.js";
export {
  DEFAULT_PALETTE,
  type SemanticPalette,
  buildSemanticPalette,
  highlightProseLine,
} from "./highlight.js";
export { completedPrefixLen } from "./block-stream.js";
export { balanceInlineBodies } from "./inline-balance.js";
export { type CodeShapeConfig, type ConfigurableSurface, createDefaultConfig } from "./config.js";

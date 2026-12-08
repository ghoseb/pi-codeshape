import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { MarkdownMessageType } from "@earendil-works/pi-coding-agent";
import type { StreamingMode } from "./markdown.js";
import { DEFAULT_TARGET_WIDTH } from "./shaper.js";
import type { LayoutMode } from "./shaper.js";

export type ConfigurableSurface = Exclude<MarkdownMessageType, "changelog">;

export const ALL_SURFACES: ReadonlyArray<ConfigurableSurface> = [
  "assistant",
  "user",
  "assistant-thinking",
  "summary",
  "custom",
];

export const ALL_LAYOUT_MODES: ReadonlyArray<LayoutMode> = [
  "codeshape",
  "calm",
  "clauses",
  "plain",
  "off",
];

export const ALL_STREAMING_MODES: ReadonlyArray<StreamingMode> = ["blocks", "end-only", "live"];

export const MIN_TARGET_WIDTH = 24;
export const MAX_TARGET_WIDTH = 160;

export interface CodeShapeConfig {
  layout: LayoutMode;
  targetWidth: number;
  streaming: StreamingMode;
  surfaces: Set<ConfigurableSurface>;
}

interface PersistedConfig {
  readonly layout?: string;
  readonly targetWidth?: number;
  readonly streaming?: string;
  readonly surfaces?: ReadonlyArray<string>;
}

export function createDefaultConfig(): CodeShapeConfig {
  return {
    layout: "codeshape",
    targetWidth: DEFAULT_TARGET_WIDTH,
    streaming: "blocks",
    surfaces: new Set<ConfigurableSurface>(["assistant"]),
  };
}

export function parseLayoutMode(value: string): LayoutMode | null {
  const normalized = value.trim().toLowerCase();
  if (normalized === "codeshape") {
    return "codeshape";
  }
  if (
    normalized === "calm" ||
    normalized === "calm-codeprose" ||
    normalized === "calm_codeprose" ||
    normalized === "codeprose"
  ) {
    return "calm";
  }
  if (
    normalized === "clauses" ||
    normalized === "clause-breaks" ||
    normalized === "clause_breaks"
  ) {
    return "clauses";
  }
  if (normalized === "plain" || normalized === "ordinary") {
    return "plain";
  }
  if (normalized === "off" || normalized === "disabled" || normalized === "none") {
    return "off";
  }
  return null;
}

export function parseStreamingMode(value: string): StreamingMode | null {
  const normalized = value.trim().toLowerCase();
  if (normalized === "blocks" || normalized === "block") {
    return "blocks";
  }
  if (normalized === "end-only" || normalized === "end_only" || normalized === "final") {
    return "end-only";
  }
  if (normalized === "live" || normalized === "immediate") {
    return "live";
  }
  return null;
}

export function parseTargetWidth(value: string | number): number | null {
  const parsed = typeof value === "number" ? value : Number.parseInt(value.trim(), 10);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) {
    return null;
  }
  if (parsed < MIN_TARGET_WIDTH || parsed > MAX_TARGET_WIDTH) {
    return null;
  }
  return parsed;
}

export function parseSurface(value: string): ConfigurableSurface | null {
  const normalized = value.trim().toLowerCase();
  if (normalized === "assistant") {
    return "assistant";
  }
  if (normalized === "user") {
    return "user";
  }
  if (normalized === "assistant-thinking" || normalized === "thinking") {
    return "assistant-thinking";
  }
  if (normalized === "summary") {
    return "summary";
  }
  if (normalized === "custom") {
    return "custom";
  }
  return null;
}

export function getDefaultConfigPath(): string {
  return join(homedir(), ".pi", "agent", "codeshape.json");
}

export function loadConfig(configPath: string = getDefaultConfigPath()): CodeShapeConfig {
  const config = createDefaultConfig();
  if (!existsSync(configPath)) {
    return config;
  }

  try {
    const raw = readFileSync(configPath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return config;
    }

    const data = parsed as PersistedConfig;
    if (typeof data.layout === "string") {
      const mode = parseLayoutMode(data.layout);
      if (mode !== null) {
        config.layout = mode;
      }
    }
    if (typeof data.targetWidth === "number") {
      const width = parseTargetWidth(data.targetWidth);
      if (width !== null) {
        config.targetWidth = width;
      }
    }
    if (typeof data.streaming === "string") {
      const stream = parseStreamingMode(data.streaming);
      if (stream !== null) {
        config.streaming = stream;
      }
    }
    if (Array.isArray(data.surfaces)) {
      const nextSurfaces = new Set<ConfigurableSurface>();
      for (const entry of data.surfaces) {
        if (typeof entry === "string") {
          const surface = parseSurface(entry);
          if (surface !== null) {
            nextSurfaces.add(surface);
          }
        }
      }
      config.surfaces = nextSurfaces;
    }
  } catch {
    // Ignore malformed config file and fall back to defaults
  }

  return config;
}

export function saveConfig(
  config: CodeShapeConfig,
  configPath: string = getDefaultConfigPath(),
): void {
  const dir = dirname(configPath);
  mkdirSync(dir, { recursive: true });
  const payload: PersistedConfig = {
    layout: config.layout,
    targetWidth: config.targetWidth,
    streaming: config.streaming,
    surfaces: ALL_SURFACES.filter((s) => config.surfaces.has(s)),
  };
  writeFileSync(configPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}

export function formatConfigSummary(config: CodeShapeConfig): string {
  const surfaces = ALL_SURFACES.filter((s) => config.surfaces.has(s));
  const surfaceText = surfaces.length > 0 ? surfaces.join(", ") : "none";
  return `layout=${config.layout} width=${config.targetWidth} stream=${config.streaming} surfaces=[${surfaceText}]`;
}

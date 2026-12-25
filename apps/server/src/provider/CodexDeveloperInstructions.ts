import type { AgentFeedbackMode } from "@t3tools/contracts/settings";
import type { V2AdditionalContextEntry } from "effect-codex-app-server/schema";
import { buildRuntimeInstructions } from "@t3tools/provider-core/server/runtimeInstructions";

import {
  T3_CODE_BROWSER_TOOL_INSTRUCTIONS,
  T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
  t3CodeOrchestrationSections,
  t3OrchestrationSections,
  type T3OrchestrationProfile,
} from "@t3tools/provider-core/server/orchestrationInstructions";

/** Codex silently truncates additionalContext values over 1,000 tokens, counted as UTF-8 bytes / 4. */
export const CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES = 4_000;
export const CODEX_BOT_CONTEXT_CHUNK_MAX_BYTES = 3_800;
export const CODEX_BOT_CONTEXT_KEY_PREFIX = "t3_code_bot_context_";

const utf8Bytes = (value: string) => Buffer.byteLength(value, "utf8");

/** Splits text into UTF-8-bounded chunks, preferring line breaks and never splitting code points. */
export function chunkCodexAdditionalContextText(
  text: string,
  maxBytes: number = CODEX_BOT_CONTEXT_CHUNK_MAX_BYTES,
): ReadonlyArray<string> {
  if (text.length === 0) return [];
  const limit = Math.max(1, maxBytes);
  if (utf8Bytes(text) <= limit) return [text];

  const chunks: Array<string> = [];
  let current = "";
  let currentBytes = 0;

  const flush = () => {
    if (current.length > 0) {
      chunks.push(current);
      current = "";
      currentBytes = 0;
    }
  };

  const pushOversizedSegment = (segment: string) => {
    for (const char of segment) {
      const charBytes = utf8Bytes(char);
      if (currentBytes > 0 && currentBytes + charBytes > limit) {
        flush();
      }
      current += char;
      currentBytes += charBytes;
    }
  };

  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const segment = i < lines.length - 1 ? `${lines[i]!}\n` : lines[i]!;
    if (segment.length === 0) continue;
    const segmentBytes = utf8Bytes(segment);
    if (currentBytes > 0 && currentBytes + segmentBytes > limit) {
      flush();
    }
    if (segmentBytes <= limit) {
      current += segment;
      currentBytes += segmentBytes;
    } else {
      pushOversizedSegment(segment);
    }
  }
  flush();
  return chunks;
}

export function buildCodexBotContextEntries(
  botSystemPrompt: string,
): Record<string, V2AdditionalContextEntry> {
  const chunks = chunkCodexAdditionalContextText(botSystemPrompt);
  return Object.fromEntries(
    chunks.map((chunk, index) => [
      `${CODEX_BOT_CONTEXT_KEY_PREFIX}${String(index + 1).padStart(2, "0")}`,
      { kind: "application" as const, value: chunk },
    ]),
  );
}

export interface T3CodeToolAvailability {
  readonly browser: boolean;
  readonly device: boolean;
  readonly nativeSubagents?: boolean;
  readonly homeWidgets?: boolean;
}

const normalizeAvailability = (
  availability: boolean | T3CodeToolAvailability,
): T3CodeToolAvailability =>
  typeof availability === "boolean" ? { browser: availability, device: false } : availability;

/** Instructions for unavailable tools would steer the model away from its remaining automation. */
const toolInstructions = (tools: T3CodeToolAvailability): string =>
  [
    tools.browser ? T3_CODE_BROWSER_TOOL_INSTRUCTIONS : "",
    tools.device ? T3_CODE_DEVICE_TOOL_INSTRUCTIONS : "",
  ]
    .filter(Boolean)
    .join("\n\n");

export interface CodexRuntimeInfo {
  readonly agentFeedback?: AgentFeedbackMode;
  readonly model: string;
  readonly modelName?: string | undefined;
  readonly reasoningEffort?: string | undefined;
}

/** Keep this outside collaboration mode; model-catalog mode text overrides client developer_instructions. */
export function buildCodexAdditionalContext(
  runtime: CodexRuntimeInfo,
  toolsAvailable: boolean | T3CodeToolAvailability = true,
  orchestrationProfile: T3OrchestrationProfile = "default",
): Record<string, V2AdditionalContextEntry> {
  const availability = normalizeAvailability(toolsAvailable);
  const tools = toolInstructions(availability);
  const sections =
    orchestrationProfile === "bot_home"
      ? t3OrchestrationSections(orchestrationProfile)
      : t3CodeOrchestrationSections(availability.nativeSubagents, {
          themeRouting: true,
          widgetRouting: availability.homeWidgets === true,
        });
  // Split values to fit per-entry caps; number keys because Codex emits them in key order.
  return {
    ...Object.fromEntries(
      sections.map((section, index) => [
        `t3_code_orchestration_${String(index + 1).padStart(2, "0")}`,
        { kind: "application" as const, value: section },
      ]),
    ),
    t3_code_runtime: {
      kind: "application",
      value: buildRuntimeInstructions({ harness: "Codex", ...runtime }),
    },
    ...(tools ? { t3_code_tools: { kind: "application", value: tools } } : {}),
  };
}

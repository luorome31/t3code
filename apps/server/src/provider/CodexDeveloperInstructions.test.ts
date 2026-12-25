import * as NodeAssert from "node:assert/strict";

import { T3_CODE_DEVICE_TOOL_INSTRUCTIONS } from "@t3tools/provider-core/server/orchestrationInstructions";
import { describe, it } from "vite-plus/test";

import {
  buildCodexAdditionalContext,
  buildCodexBotContextEntries,
  chunkCodexAdditionalContextText,
  CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES,
  CODEX_BOT_CONTEXT_CHUNK_MAX_BYTES,
} from "./CodexDeveloperInstructions.ts";

describe("buildCodexAdditionalContext", () => {
  describe.each([
    { model: "custom-model", modelName: "Custom 🦊 Model", reasoningEffort: "xhigh" },
  ])("with runtime $model", (runtime) => {
    it.each([
      { availability: undefined, profile: undefined },
      { availability: { browser: true, device: true }, profile: "default" as const },
      { availability: { browser: true, device: true }, profile: "bot_home" as const },
      {
        availability: { browser: true, device: true, nativeSubagents: false, homeWidgets: true },
        profile: "default" as const,
      },
    ])(
      "keeps every entry within Codex's per-entry cap with tools $availability and profile $profile",
      ({ availability, profile }) => {
        const context = buildCodexAdditionalContext(runtime, availability, profile);

        for (const [key, entry] of Object.entries(context)) {
          // Codex counts ceil(UTF-8 bytes / 4) tokens, excluding keys and wrappers.
          const bytes = Buffer.byteLength(entry.value, "utf8");
          const limit = CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES;
          NodeAssert.ok(
            bytes <= limit,
            `${key}: ${bytes} UTF-8 bytes exceeds Codex's ${limit}-byte per-entry cap by ${bytes - limit} bytes; split the instructions into separate entries to avoid silent truncation`,
          );
        }
      },
    );
  });
});

describe("Codex runtime context", () => {
  it("flattens multiline metadata into single-line runtime info", () => {
    const instructions = runtimeInstructions({
      model: "gpt\n5.3\ncodex",
      reasoningEffort: " high\neffort ",
    });

    NodeAssert.match(instructions, /as gpt 5\.3 codex with high effort reasoning effort/);
    NodeAssert.doesNotMatch(instructions, /<runtime_info>[^<]*\n/);
  });
});

describe("Codex orchestration context", () => {
  it("routes subagents native first, delegate_task for the rest", () => {
    const orchestration = Object.entries(buildCodexAdditionalContext({ model: "gpt-6.1-sol" }))
      .filter(([key]) => key.startsWith("t3_code_orchestration_"))
      .map(([, entry]) => entry.value)
      .join("\n");

    NodeAssert.ok(orchestration.includes("use your native tool for a child on your provider"));
    NodeAssert.ok(orchestration.includes("`run_in_background:false`"));
    NodeAssert.ok(orchestration.includes("Use `delegate_task` for another provider's model"));
    NodeAssert.ok(
      orchestration.includes("Background agent: `delegate_task`, never a background `Agent`."),
    );
    NodeAssert.ok(orchestration.includes("a new `delegate_task` by default"));
    NodeAssert.ok(!orchestration.includes("inheritedOptions"));
    NodeAssert.ok(!orchestration.includes("Prefer native"));
    // The ACP terminal fallback is ACP-only; Codex agents never need it.
    NodeAssert.ok(!orchestration.includes("acp-mcp-call"));
  });

  it("uses bot_home coordinator sections when orchestrationProfile is bot_home", () => {
    const orchestration = Object.entries(
      buildCodexAdditionalContext({ model: "gpt-6.1-sol" }, true, "bot_home"),
    )
      .filter(([key]) => key.startsWith("t3_code_orchestration_"))
      .map(([, entry]) => entry.value)
      .join("\n");

    NodeAssert.ok(orchestration.includes("`bot_dispatch_work`"));
    NodeAssert.ok(!orchestration.includes("Ordinary coding tasks need no T3 tools."));
  });
});

describe("Codex device context", () => {
  it("adds the shared device block only when the session holds device access", () => {
    const tools = (device: boolean) =>
      buildCodexAdditionalContext({ model: "gpt-6.1-sol" }, { browser: true, device }).t3_code_tools
        ?.value ?? "";

    NodeAssert.ok(tools(true).includes(T3_CODE_DEVICE_TOOL_INSTRUCTIONS));
    NodeAssert.ok(!tools(true).includes("ToolSearch"));
    NodeAssert.ok(!tools(false).includes("## T3 Code devices"));
  });
});

function runtimeInstructions(runtime: Parameters<typeof buildCodexAdditionalContext>[0]) {
  return buildCodexAdditionalContext(runtime).t3_code_runtime!.value;
}

describe("Codex bot context entries", () => {
  it("chunks multiline and multibyte text within UTF-8 limits without splitting code points", () => {
    const input = [
      "# Bot Context",
      "Line with emoji: " + "🦊".repeat(1_200),
      "Line with CJK: " + "漢字".repeat(900),
      "Tail line.",
    ].join("\n");
    const chunks = chunkCodexAdditionalContextText(input, CODEX_BOT_CONTEXT_CHUNK_MAX_BYTES);
    NodeAssert.ok(chunks.length >= 2);
    NodeAssert.equal(chunks.join(""), input);
    for (const chunk of chunks) {
      NodeAssert.ok(Buffer.byteLength(chunk, "utf8") <= CODEX_BOT_CONTEXT_CHUNK_MAX_BYTES);
      NodeAssert.ok(
        !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(chunk),
      );
    }

    const entries = buildCodexBotContextEntries(input);
    const keys = Object.keys(entries);
    NodeAssert.equal(keys[0], "t3_code_bot_context_01");
    NodeAssert.equal(keys[1], "t3_code_bot_context_02");
    for (const entry of Object.values(entries)) {
      NodeAssert.equal(entry.kind, "application");
      NodeAssert.ok(Buffer.byteLength(entry.value, "utf8") <= CODEX_BOT_CONTEXT_CHUNK_MAX_BYTES);
    }
    NodeAssert.deepEqual(buildCodexBotContextEntries(""), {});
  });
});

import { assert, describe, it } from "@effect/vitest";

import {
  T3_CODE_BOT_HOME_ORCHESTRATION_INSTRUCTIONS,
  T3_CODE_BOT_HOME_ORCHESTRATION_SECTIONS,
  T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
  T3_CODE_DEVICE_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH,
  T3_CODE_ORCHESTRATION_INSTRUCTIONS,
  T3_CODE_ORCHESTRATION_SECTIONS,
  t3AcpPromptWithInstructions,
  t3OrchestrationInstructions,
  t3OrchestrationPrompt,
  t3OrchestrationSystemPrompt,
  t3OrchestrationSections,
} from "./orchestrationInstructions.ts";

describe("T3 device instructions", () => {
  it("route device work through device_open and give Claude the line that loads the tools", () => {
    for (const intent of ["`device_list`", "`device_open`", "`agent-device`", "ssh", "`hostId`"]) {
      assert.include(T3_CODE_DEVICE_TOOL_INSTRUCTIONS, intent);
    }
    assert.notInclude(T3_CODE_DEVICE_TOOL_INSTRUCTIONS, "ToolSearch");
    const loadLine =
      " Load them with ToolSearch `select:mcp__t3-code__device_list,mcp__t3-code__device_open,mcp__t3-code__device_screenshot,mcp__t3-code__device_close`.";
    assert.include(T3_CODE_DEVICE_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH, loadLine);
    assert.equal(
      T3_CODE_DEVICE_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH.replace(loadLine, ""),
      T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
    );
  });

  it("open the app before the returned command's snapshots, screenshots and input", () => {
    assert.include(
      T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
      "its snapshots, screenshots and input need `open <app>` first,",
    );
  });

  it("keep the failure rule from taking over or closing a session another thread holds", () => {
    // agent-device's DEVICE_IN_USE advice is to rerun with the owner's --session or close it first.
    assert.include(
      T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
      "follow its advice once, but never reuse or close another session; if it still fails,",
    );
  });

  it("reach OpenCode and Cursor only when the session holds device access", () => {
    assert.include(t3OrchestrationSystemPrompt(true, true), T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.notInclude(t3OrchestrationSystemPrompt(true, false), "## T3 Code devices");
    assert.isUndefined(t3OrchestrationSystemPrompt(false, true));

    const firstRun = (hasDeviceTools: boolean) =>
      t3OrchestrationPrompt({
        prompt: "Check the login screen.",
        hasT3Mcp: true,
        hasDeviceTools,
        orchestrationDelivered: false,
        deviceInstructionsDelivered: false,
      });
    assert.include(firstRun(true), T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.notInclude(firstRun(false), "## T3 Code devices");

    const laterRun = (deviceInstructionsDelivered: boolean) =>
      t3OrchestrationPrompt({
        prompt: "Check the login screen.",
        hasT3Mcp: true,
        hasDeviceTools: true,
        orchestrationDelivered: true,
        deviceInstructionsDelivered,
      });
    assert.include(laterRun(false), T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.notInclude(laterRun(false), T3_CODE_ORCHESTRATION_INSTRUCTIONS.trim());
    assert.equal(laterRun(true), "Check the login screen.");
  });

  it("reach ACP agents again when device access changes mid-thread", () => {
    const state = { interactionMode: "default", hasT3Mcp: true, hasDeviceTools: false } as const;
    const withDevices = t3AcpPromptWithInstructions({
      prompt: "Check the login screen.",
      state: { ...state, hasDeviceTools: true },
      previousState: state,
    });
    assert.include(withDevices, T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.equal(
      t3AcpPromptWithInstructions({ prompt: "Again.", state, previousState: state }),
      "Again.",
    );
    assert.notInclude(t3AcpPromptWithInstructions({ prompt: "Hi.", state }), "## T3 Code devices");
  });
});

describe("T3 orchestration profiles", () => {
  it("keeps default profile identical to base orchestration sections and instructions", () => {
    assert.strictEqual(t3OrchestrationSections(), T3_CODE_ORCHESTRATION_SECTIONS);
    assert.strictEqual(t3OrchestrationSections("default"), T3_CODE_ORCHESTRATION_SECTIONS);
    assert.strictEqual(t3OrchestrationInstructions(), T3_CODE_ORCHESTRATION_INSTRUCTIONS);
    assert.strictEqual(t3OrchestrationInstructions("default"), T3_CODE_ORCHESTRATION_INSTRUCTIONS);
    assert.strictEqual(
      t3OrchestrationSections("bot_home"),
      T3_CODE_BOT_HOME_ORCHESTRATION_SECTIONS,
    );
    assert.strictEqual(
      t3OrchestrationInstructions("bot_home"),
      T3_CODE_BOT_HOME_ORCHESTRATION_INSTRUCTIONS,
    );
  });

  it("keeps every bot_home section under Codex's 4,000-byte cap and frames coordinator dispatch", () => {
    for (const [index, section] of T3_CODE_BOT_HOME_ORCHESTRATION_SECTIONS.entries()) {
      const bytes = Buffer.byteLength(section, "utf8");
      assert.isBelow(
        bytes,
        4_000,
        `bot_home section ${index + 1} is ${bytes} UTF-8 bytes (must stay below 4,000)`,
      );
    }
    const text = T3_CODE_BOT_HOME_ORCHESTRATION_INSTRUCTIONS;
    for (const expected of [
      "Home Chat",
      "`bot_dispatch_work`",
      "`bot_memory_append`",
      "`delegate_task`",
      "`orchestrator_capabilities`",
      "`task_cancel`",
      "`t3_environment_links`",
      "`html_preview`",
    ]) {
      assert.include(text, expected);
    }
    assert.notInclude(text, "Ordinary coding tasks need no T3 tools.");
  });

  it("delivers bot_home instructions through system prompt, prompt wrapper, and ACP profile transitions", () => {
    const botHomeSystem = t3OrchestrationSystemPrompt(true, false, "bot_home");
    assert.include(botHomeSystem, "`bot_dispatch_work`");
    assert.notInclude(botHomeSystem, "Ordinary coding tasks need no T3 tools.");
    assert.isUndefined(t3OrchestrationSystemPrompt(false, false, "bot_home"));

    const botHomePrompt = t3OrchestrationPrompt({
      prompt: "Investigate test flake.",
      hasT3Mcp: true,
      hasDeviceTools: false,
      orchestrationDelivered: false,
      deviceInstructionsDelivered: false,
      orchestrationProfile: "bot_home",
    });
    assert.include(botHomePrompt, "`bot_dispatch_work`");
    assert.notInclude(botHomePrompt, "Ordinary coding tasks need no T3 tools.");

    const defaultState = {
      interactionMode: "default",
      hasT3Mcp: true,
      hasDeviceTools: false,
    } as const;
    const botHomeState = {
      ...defaultState,
      orchestrationProfile: "bot_home",
    } as const;
    assert.equal(
      t3AcpPromptWithInstructions({
        prompt: "Same profile.",
        state: { ...defaultState, orchestrationProfile: "default" },
        previousState: defaultState,
      }),
      "Same profile.",
    );
    const switchedToBotHome = t3AcpPromptWithInstructions({
      prompt: "Check CI.",
      state: botHomeState,
      previousState: defaultState,
    });
    assert.include(switchedToBotHome, "`bot_dispatch_work`");
    assert.equal(
      t3AcpPromptWithInstructions({
        prompt: "Still bot home.",
        state: botHomeState,
        previousState: botHomeState,
      }),
      "Still bot home.",
    );
    const switchedBackToDefault = t3AcpPromptWithInstructions({
      prompt: "Regular coding now.",
      state: { ...defaultState, orchestrationProfile: "default" },
      previousState: botHomeState,
    });
    assert.include(switchedBackToDefault, "Ordinary coding tasks need no T3 tools.");
  });

  it("delivers botSystemPrompt on first turn only even without T3 MCP", () => {
    const baseAcpState = {
      interactionMode: "default",
      hasT3Mcp: false,
      hasDeviceTools: false,
    } as const;
    const acpWithBot = t3AcpPromptWithInstructions({
      prompt: "Hello",
      state: { ...baseAcpState, botSystemPrompt: "# Bot Context\nBe crisp." },
    });
    assert.include(acpWithBot, "# Bot Context\nBe crisp.");
    assert.equal(
      t3AcpPromptWithInstructions({
        prompt: "Turn 2",
        state: { ...baseAcpState, botSystemPrompt: "# Bot Context\nBe crisp." },
        previousState: baseAcpState,
      }),
      "Turn 2",
    );
    assert.equal(
      t3AcpPromptWithInstructions({ prompt: "Plain", state: baseAcpState }),
      "<t3_code_instructions>\n## T3 Code interaction mode: Default\n\nPrefer making reasonable assumptions and carrying out the user's request. Ask a concise question only when a missing user decision would materially change the result. Treat this mode as active until T3 Code supplies a different interaction-mode instruction.\n</t3_code_instructions>\n\n<user_request>\nPlain\n</user_request>",
    );

    const promptWithoutMcp = t3OrchestrationPrompt({
      prompt: "Hi",
      hasT3Mcp: false,
      hasDeviceTools: false,
      orchestrationDelivered: false,
      deviceInstructionsDelivered: false,
      botSystemPrompt: "# Bot Context\nStay focused.",
    });
    assert.include(promptWithoutMcp, "# Bot Context\nStay focused.");
    assert.notInclude(promptWithoutMcp, "Ordinary coding tasks need no T3 tools.");
    assert.equal(
      t3OrchestrationPrompt({
        prompt: "Hi",
        hasT3Mcp: false,
        hasDeviceTools: false,
        orchestrationDelivered: false,
        deviceInstructionsDelivered: false,
      }),
      "Hi",
    );
  });
});

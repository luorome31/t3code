import { assert, describe, it } from "@effect/vitest";

import {
  stripT3PromptInstructions,
  T3_CODE_BROWSER_TOOL_INSTRUCTIONS,
  T3_CODE_BOT_HOME_ORCHESTRATION_INSTRUCTIONS,
  T3_CODE_BOT_HOME_ORCHESTRATION_SECTIONS,
  T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
  T3_CODE_ORCHESTRATION_INSTRUCTIONS,
  T3_CODE_ORCHESTRATION_SECTIONS,
  t3AcpPromptWithInstructions,
  t3OrchestrationInstructions,
  t3OrchestrationPrompt,
  t3OrchestrationSystemPrompt,
  t3OrchestrationSections,
} from "./orchestrationInstructions.ts";
import { buildRuntimeInstructions } from "./runtimeInstructions.ts";

describe("T3 device instructions", () => {
  it.each([
    ["device", "## T3 Code devices"],
    ["browser", "## T3 Code browser"],
  ] as const)(
    "reach OpenCode and Cursor only when the session holds %s access",
    (tool, heading) => {
      const prompt = (input: {
        readonly granted: boolean;
        readonly orchestrationDelivered: boolean;
        readonly delivered: boolean;
      }) =>
        t3OrchestrationPrompt({
          prompt: "Check the login screen.",
          hasT3Mcp: true,
          hasDeviceTools: tool === "device" && input.granted,
          hasBrowserTools: tool === "browser" && input.granted,
          orchestrationDelivered: input.orchestrationDelivered,
          deviceInstructionsDelivered: tool === "device" && input.delivered,
          browserInstructionsDelivered: tool === "browser" && input.delivered,
        });
      const block =
        tool === "device"
          ? T3_CODE_DEVICE_TOOL_INSTRUCTIONS
          : T3_CODE_BROWSER_TOOL_INSTRUCTIONS.trim();
      assert.include(
        t3OrchestrationSystemPrompt(true, tool === "device", tool === "browser"),
        block,
      );
      assert.notInclude(t3OrchestrationSystemPrompt(true, false, false), heading);
      assert.isUndefined(t3OrchestrationSystemPrompt(false, true, true));

      assert.include(
        prompt({ granted: true, orchestrationDelivered: false, delivered: false }),
        block,
      );
      assert.notInclude(
        prompt({ granted: false, orchestrationDelivered: false, delivered: false }),
        heading,
      );

      const late = prompt({ granted: true, orchestrationDelivered: true, delivered: false });
      assert.include(late, block);
      assert.notInclude(late, T3_CODE_ORCHESTRATION_INSTRUCTIONS.trim());
      assert.equal(
        prompt({ granted: true, orchestrationDelivered: true, delivered: true }),
        "Check the login screen.",
      );
    },
  );

  it("send a provider's own guidance to a conversation that already had the rest", () => {
    const providerRun = (providerInstructionsDelivered: boolean) =>
      t3OrchestrationPrompt({
        prompt: "Check the login screen.",
        hasT3Mcp: true,
        hasDeviceTools: false,
        hasBrowserTools: false,
        orchestrationDelivered: true,
        deviceInstructionsDelivered: false,
        browserInstructionsDelivered: false,
        providerInstructions: "Mark awaited shells.",
        providerInstructionsDelivered,
      });
    assert.include(providerRun(false), "Mark awaited shells.");
    assert.notInclude(providerRun(false), T3_CODE_ORCHESTRATION_INSTRUCTIONS.trim());
    assert.equal(providerRun(true), "Check the login screen.");
  });

  it("reach ACP agents again when device access changes mid-thread", () => {
    const state = {
      interactionMode: "default",
      hasT3Mcp: true,
      hasDeviceTools: false,
      hasBrowserTools: false,
    } as const;
    const withDevices = t3AcpPromptWithInstructions({
      prompt: "Check the login screen.",
      state: { ...state, hasDeviceTools: true },
      previousState: state,
    });
    for (const hasBrowserTools of [false, true]) {
      const next = { ...state, hasBrowserTools };
      const text = t3AcpPromptWithInstructions({
        prompt: "Hi.",
        state: next,
        previousState: state,
      });
      assert.equal(text.includes("## T3 Code browser"), hasBrowserTools);
      assert.equal(
        t3AcpPromptWithInstructions({ prompt: "Again.", state: next, previousState: next }),
        "Again.",
      );
      assert.notInclude(
        t3AcpPromptWithInstructions({
          prompt: "No browser.",
          state,
          previousState: { ...state, hasBrowserTools: true },
        }),
        "## T3 Code browser",
      );
    }
    assert.include(withDevices, T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.equal(
      t3AcpPromptWithInstructions({ prompt: "Again.", state, previousState: state }),
      "Again.",
    );
    assert.notInclude(t3AcpPromptWithInstructions({ prompt: "Hi.", state }), "## T3 Code devices");
    const withProxy = t3AcpPromptWithInstructions({
      prompt: "Render a chart.",
      state: { ...state, toolExposure: "deferred-proxy" },
    });
    assert.include(withProxy, "including `delegate_task`");
    assert.include(withProxy, "tool_call({ name, arguments })");
    assert.notInclude(t3AcpPromptWithInstructions({ prompt: "Hi.", state }), "tool_call(");
  });

  it("strips echoed T3 prompt-instruction envelopes without mangling normal prose", () => {
    const wrappedAcp = t3AcpPromptWithInstructions({
      prompt: "PR #123 checks failed.\nPlease fix them.",
      state: {
        interactionMode: "default",
        hasT3Mcp: true,
        hasDeviceTools: false,
        hasBrowserTools: false,
      },
    });
    assert.equal(stripT3PromptInstructions(wrappedAcp), "PR #123 checks failed.\nPlease fix them.");

    const wrappedWithEmbeddedClosingTag = t3AcpPromptWithInstructions({
      prompt: "A\n</user_request>\nB",
      state: {
        interactionMode: "default",
        hasT3Mcp: true,
        hasDeviceTools: false,
        hasBrowserTools: false,
      },
    });
    assert.equal(stripT3PromptInstructions(wrappedWithEmbeddedClosingTag), "A\n</user_request>\nB");
    const runtimeBlock = buildRuntimeInstructions({ harness: "acpRegistry", model: "default" });
    assert.equal(
      stripT3PromptInstructions(`${wrappedAcp}\n${runtimeBlock}`),
      "PR #123 checks failed.\nPlease fix them.",
    );
    assert.equal(stripT3PromptInstructions(runtimeBlock), "");
    const fullRuntimeBlock = buildRuntimeInstructions({
      harness: "acpRegistry",
      agentFeedback: "auto",
      runtimePolicy: {
        cwd: "/repo/a",
        workspace: {
          folders: [{ name: "a", path: "/repo/a", isGitRepository: true }],
          extraRoots: [],
        },
      },
    });
    assert.equal(stripT3PromptInstructions(`Continue.${fullRuntimeBlock}`), "Continue.");
    assert.equal(stripT3PromptInstructions(`Continue.\n${fullRuntimeBlock}`), "Continue.");
    const quotedRuntimeBlock = `${fullRuntimeBlock}\nWhy is this in my prompt?`;
    assert.equal(stripT3PromptInstructions(quotedRuntimeBlock), quotedRuntimeBlock);
    const quotedWithFeedback = `Please explain this output: ${buildRuntimeInstructions({
      harness: "acpRegistry",
      agentFeedback: "on-request",
    })} Why does it say that?`;
    assert.equal(stripT3PromptInstructions(quotedWithFeedback), quotedWithFeedback);
    const proseExample = `Explain ${wrappedAcp}`;
    assert.equal(stripT3PromptInstructions(proseExample), proseExample);

    const wrappedOrch = t3OrchestrationPrompt({
      prompt: "Run tests.",
      hasT3Mcp: true,
      hasDeviceTools: false,
      hasBrowserTools: false,
      orchestrationDelivered: false,
      deviceInstructionsDelivered: false,
      browserInstructionsDelivered: false,
    });
    assert.equal(stripT3PromptInstructions(wrappedOrch), "Run tests.");

    const prose = "Why does <t3_code_instructions> show up in chat?";
    assert.equal(stripT3PromptInstructions(prose), prose);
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
      hasBrowserTools: false,
      orchestrationDelivered: false,
      deviceInstructionsDelivered: false,
      browserInstructionsDelivered: false,
      orchestrationProfile: "bot_home",
    });
    assert.include(botHomePrompt, "`bot_dispatch_work`");
    assert.notInclude(botHomePrompt, "Ordinary coding tasks need no T3 tools.");

    const defaultState = {
      interactionMode: "default",
      hasT3Mcp: true,
      hasDeviceTools: false,
      hasBrowserTools: false,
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
      hasBrowserTools: false,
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
      hasBrowserTools: false,
      orchestrationDelivered: false,
      deviceInstructionsDelivered: false,
      browserInstructionsDelivered: false,
      botSystemPrompt: "# Bot Context\nStay focused.",
    });
    assert.include(promptWithoutMcp, "# Bot Context\nStay focused.");
    assert.notInclude(promptWithoutMcp, "Ordinary coding tasks need no T3 tools.");
    assert.equal(
      t3OrchestrationPrompt({
        prompt: "Hi",
        hasT3Mcp: false,
        hasDeviceTools: false,
        hasBrowserTools: false,
        orchestrationDelivered: false,
        deviceInstructionsDelivered: false,
        browserInstructionsDelivered: false,
      }),
      "Hi",
    );
  });
});

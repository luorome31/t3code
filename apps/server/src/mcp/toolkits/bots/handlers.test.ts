import { expect, it } from "@effect/vitest";
import {
  BotError,
  BotGroupId,
  BotGroupItemId,
  BotGroupMessageId,
  BotGroupRoomId,
  BotHandoffId,
  BotId,
  BotItemId,
  BotRunId,
  CommandId,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type Bot,
  type BotAgentSwitchResult,
  type BotAgentSwitchServiceInput,
  type BotGroup,
  type BotGroupItem,
  type BotGroupMentionResult,
  type BotGroupMentionServiceInput,
  type BotGroupMessage,
  type BotGroupMessageSendResult,
  type BotGroupUpsertServiceInput,
  type BotHandoff,
  type BotHomeFile,
  type BotImportInspectInput,
  type BotItem,
  type BotItemHandoffInput,
  type BotItemListInput,
  type BotItemUpsertServiceInput,
  type BotLookAroundRunInput,
  type BotMentionResult,
  type BotMentionServiceInput,
  type BotRun,
  type BotRunListInput,
  type BotSendResult,
  type BotSendServiceInput,
  type BotSkillListInput,
  type BotSuggestionCreateInput,
  type BotSuggestionConvertInput,
  BotSuggestionId,
  type BotThreadAssociation,
  type BotToolPolicyGetInput,
  type BotUpkeepApplyInput,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { McpSchema } from "effect/ai";

import { advertisedJsonSchema } from "../../advertisedJsonSchema.ts";
import * as BotGroupService from "../../../bots/BotGroupService.ts";
import * as BotService from "../../../bots/BotService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as BotHandlers from "./handlers.ts";
import { BotsToolkit } from "./tools.ts";

const botId = BotId.make("bot-toolkit");
const projectId = ProjectId.make("project-bot-toolkit");
const bot: Bot = {
  id: botId,
  name: "Operator",
  purpose: "Watch the repo",
  homeProjectId: projectId,
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.5" },
  runtimeMode: "approval-required",
  interactionMode: "default",
  workspaceStrategy: { type: "root" },
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
};
const threadId = ThreadId.make("thread-bot-toolkit");
const association: BotThreadAssociation = {
  botId,
  threadId,
  kind: "home",
  contextHash: "hash:1",
  updatedAt: "2026-11-01T00:00:00.000Z",
};
const homeFile = (kind: "soul" | "memory", content: string): BotHomeFile => ({
  botId,
  kind,
  content,
  revision: 1,
  contentHash: `hash:${kind}`,
  updatedAt: "2026-11-01T00:00:00.000Z",
});
const sendResult: BotSendResult = {
  botId,
  threadId,
  messageId: "message-bot-toolkit" as BotSendResult["messageId"],
  runId: "run-bot-toolkit" as NonNullable<BotSendResult["runId"]>,
  status: "running",
  delivery: "started",
};
const sourceThreadId = ThreadId.make("thread-bot-source");
const item: BotItem = {
  id: BotItemId.make("item-bot-toolkit"),
  botId,
  title: "Check the deploy",
  body: "",
  status: "needs_you",
  waitingReason: "Which environment?",
  suggestedReplies: ["staging", "prod"],
  assignee: "user",
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
};
const handoff: BotHandoff = {
  id: BotHandoffId.make("handoff-bot-toolkit"),
  itemId: item.id,
  botId,
  from: "bot",
  to: "user",
  note: "Over to you",
  createdAt: "2026-11-01T00:00:00.000Z",
};
const mentionResult: BotMentionResult = {
  botId,
  threadId,
  messageId: "message-bot-mention" as BotMentionResult["messageId"],
  runId: "run-bot-mention" as NonNullable<BotMentionResult["runId"]>,
  status: "running",
  delivery: "started",
  sourceThreadId,
};
const switchResult: BotAgentSwitchResult = {
  bot: {
    ...bot,
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.6" },
  },
  threadId,
  appliedToThread: true,
};
const run: BotRun = {
  id: BotRunId.make("run-bot-toolkit"),
  botId,
  sourceKind: "manual",
  commandId: CommandId.make("command-bot-toolkit"),
  threadId,
  modelSelection: bot.modelSelection,
  contextHash: "hash:1",
  status: "succeeded",
  startedAt: "2026-11-01T00:00:00.000Z",
};

const clientScope: McpInvocationContext.McpInvocationScope = {
  environmentId: EnvironmentId.make("environment"),
  requestNamespace: "client:session",
  thread: undefined,
  client: { sessionId: "session", label: "Claude Code", access: "auto-accept-edits" },
  capabilities: new Set(["orchestration"]),
  issuedAt: 0,
};
const threadScope: McpInvocationContext.McpInvocationScope = {
  environmentId: EnvironmentId.make("environment"),
  requestNamespace: "provider:session",
  thread: {
    threadId,
    providerSessionId: "provider:session",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
  capabilities: new Set(["orchestration"]),
  issuedAt: 0,
};

it("advertises bot_list with an object input schema", () => {
  const schema = advertisedJsonSchema(BotsToolkit.tools.bot_list);
  expect(schema.type).toBe("object");
  expect(schema).not.toHaveProperty("not");
});

it("advertises bot_item_list with an object input schema", () => {
  const schema = advertisedJsonSchema(BotsToolkit.tools.bot_item_list);
  expect(schema.type).toBe("object");
  expect(schema).not.toHaveProperty("not");
});

it.effect("bot_list and bot_get read bots and bot_send stamps provenance with caller limits", () =>
  Effect.gen(function* () {
    const state = { error: null as BotError | null };
    const sends: Array<{
      input: BotSendServiceInput;
      options: BotService.BotSendOptions | undefined;
    }> = [];
    const gets: Array<BotId> = [];
    const dependencies = Layer.mergeAll(
      Layer.succeed(McpInvocationContext.McpInvocationContext, clientScope),
      Layer.mock(ThreadManagementService.ThreadManagementService)({}),
      Layer.mock(BotService.BotService)({
        assertToolAllowed: () => Effect.void,
        list: () => Effect.succeed({ bots: [bot], threads: [association] }),
        get: (id) => {
          gets.push(id);
          return Effect.succeed({
            bot,
            threads: [association],
            soul: homeFile("soul", "Stay careful."),
            memory: homeFile("memory", "Prod is fragile."),
          });
        },
        send: (input, options) => {
          sends.push({ input, options });
          return state.error === null ? Effect.succeed(sendResult) : Effect.fail(state.error);
        },
      }),
    );
    const toolkit = yield* BotsToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(BotHandlers.layer).pipe(Layer.provide(dependencies)),
      ),
    );
    const call = <Name extends "bot_list" | "bot_get" | "bot_send">(name: Name, params: unknown) =>
      toolkit.handle(name, params as never).pipe(
        Stream.unwrap,
        Stream.runCollect,
        Effect.provide(dependencies),
        Effect.map((results) => results.at(-1)?.result),
      );

    expect(yield* call("bot_list", {})).toEqual({ bots: [bot], threads: [association] });
    expect(yield* call("bot_get", { botId })).toMatchObject({
      bot: { id: botId },
      soul: { content: "Stay careful." },
      memory: { content: "Prod is fragile." },
    });
    expect(gets).toEqual([botId]);

    expect(yield* call("bot_send", { botId, text: "Hello bot" })).toEqual(sendResult);
    expect(sends).toHaveLength(1);
    expect(sends[0]?.input).toMatchObject({
      botId,
      text: "Hello bot",
      createdBy: "agent",
      creationSource: "mcp",
    });
    expect(sends[0]?.options).toEqual({
      modeCeiling: { runtimeMode: "auto-accept-edits", interactionMode: "default" },
    });

    state.error = new BotError({ reason: "mode_ceiling", botId });
    expect(yield* call("bot_send", { botId, text: "Again" })).toMatchObject({
      code: "capability_denied",
      message: "The bot's home thread runs in a mode above this caller's limit.",
    });
  }),
);

it.effect("bot item tools and bot_mention stamp provenance and map failures", () =>
  Effect.gen(function* () {
    const state = { error: null as BotError | null };
    const listed: Array<BotItemListInput> = [];
    const upserted: Array<BotItemUpsertServiceInput> = [];
    const handedOff: Array<BotItemHandoffInput> = [];
    const mentioned: Array<BotMentionServiceInput> = [];
    const mentionOptions: Array<BotService.BotSendOptions | undefined> = [];
    const dependencies = Layer.mergeAll(
      Layer.succeed(McpInvocationContext.McpInvocationContext, clientScope),
      Layer.mock(ThreadManagementService.ThreadManagementService)({}),
      Layer.mock(BotService.BotService)({
        assertToolAllowed: () => Effect.void,
        findItem: (id) => Effect.succeed(id === item.id ? item : null),
        listItems: (input) => {
          listed.push(input);
          return state.error === null
            ? Effect.succeed({ items: [item], handoffs: [handoff] })
            : Effect.fail(state.error);
        },
        upsertItem: (input) => {
          upserted.push(input);
          return Effect.succeed({ item });
        },
        handoffItem: (input) => {
          handedOff.push(input);
          return Effect.succeed({ item, handoff });
        },
        mention: (input, options) => {
          mentioned.push(input);
          mentionOptions.push(options);
          return Effect.succeed(mentionResult);
        },
      }),
    );
    const toolkit = yield* BotsToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(BotHandlers.layer).pipe(Layer.provide(dependencies)),
      ),
    );
    const call = <
      Name extends "bot_item_list" | "bot_item_upsert" | "bot_item_handoff" | "bot_mention",
    >(
      name: Name,
      params: unknown,
    ) =>
      toolkit.handle(name, params as never).pipe(
        Stream.unwrap,
        Stream.runCollect,
        Effect.provide(dependencies),
        Effect.map((results) => results.at(-1)?.result),
      );

    expect(yield* call("bot_item_list", { botId })).toEqual({
      items: [item],
      handoffs: [handoff],
    });
    expect(listed).toEqual([{ botId }]);

    expect(
      yield* call("bot_item_upsert", {
        botId,
        title: "Check the deploy",
        status: "open",
        clientRequestId: "item-1",
      }),
    ).toEqual({ item });
    expect(upserted[0]).toMatchObject({
      botId,
      title: "Check the deploy",
      status: "open",
      clientRequestId: "item-1",
      createdBy: "agent",
      creationSource: "mcp",
    });

    expect(
      yield* call("bot_item_handoff", { itemId: item.id, to: "user", note: "Over to you" }),
    ).toEqual({ item, handoff });
    expect(handedOff).toEqual([{ itemId: item.id, to: "user", note: "Over to you" }]);

    expect(
      yield* call("bot_mention", {
        targetBotId: botId,
        sourceThreadId,
        text: "Please check this",
        clientRequestId: "mention-1",
      }),
    ).toEqual(mentionResult);
    expect(mentioned[0]).toMatchObject({
      targetBotId: botId,
      sourceThreadId,
      text: "Please check this",
      clientRequestId: "mention-1",
      createdBy: "agent",
      creationSource: "mcp",
    });
    expect(mentionOptions).toEqual([
      { modeCeiling: { runtimeMode: "auto-accept-edits", interactionMode: "default" } },
    ]);

    state.error = new BotError({ reason: "item_not_found" });
    expect(yield* call("bot_item_list", {})).toMatchObject({
      code: "invalid_request",
      message: "The bot item was not found.",
    });
  }),
);

it.effect("bot_mention requires the calling thread as its source and applies caller limits", () =>
  Effect.gen(function* () {
    const mentioned: Array<{
      input: BotMentionServiceInput;
      options: BotService.BotSendOptions | undefined;
    }> = [];
    const dependencies = Layer.mergeAll(
      Layer.succeed(McpInvocationContext.McpInvocationContext, threadScope),
      Layer.mock(ThreadManagementService.ThreadManagementService)({
        getThreadShell: (id) => Effect.succeed(id === threadId ? liveThreadShell(threadId) : null),
      }),
      Layer.mock(BotService.BotService)({
        assertToolAllowed: () => Effect.void,
        mention: (input, options) => {
          mentioned.push({ input, options });
          return Effect.succeed(mentionResult);
        },
      }),
    );
    const toolkit = yield* BotsToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(BotHandlers.layer).pipe(Layer.provide(dependencies)),
      ),
    );
    const call = (params: unknown) =>
      toolkit.handle("bot_mention", params as never).pipe(
        Stream.unwrap,
        Stream.runCollect,
        Effect.provide(dependencies),
        Effect.map((results) => results.at(-1)?.result),
      );

    const spoofed = yield* call({
      targetBotId: botId,
      sourceThreadId,
      text: "Please check this",
    });
    expect(spoofed).toMatchObject({
      code: "invalid_request",
      message: "sourceThreadId must be the calling thread.",
    });
    expect(mentioned).toHaveLength(0);

    yield* call({ targetBotId: botId, sourceThreadId: threadId, text: "Please check this" });
    expect(mentioned[0]).toMatchObject({
      input: {
        targetBotId: botId,
        sourceThreadId: threadId,
        createdBy: "agent",
        creationSource: "mcp",
      },
      options: { modeCeiling: { runtimeMode: "full-access", interactionMode: "default" } },
    });
  }),
);

it.effect("bot_memory_append acts for the calling thread", () =>
  Effect.gen(function* () {
    const appended: Array<{ botId?: BotId; text: string; threadId?: ThreadId }> = [];
    const dependencies = Layer.mergeAll(
      Layer.succeed(McpInvocationContext.McpInvocationContext, threadScope),
      Layer.mock(ThreadManagementService.ThreadManagementService)({
        getThreadShell: (id) => Effect.succeed(id === threadId ? liveThreadShell(threadId) : null),
      }),
      Layer.mock(BotService.BotService)({
        assertToolAllowed: () => Effect.void,
        appendMemoryForThread: (input) => {
          appended.push(input);
          return Effect.succeed({
            botId,
            memory: homeFile("memory", "Prod is fragile.\nRemember the release."),
          });
        },
      }),
    );
    const toolkit = yield* BotsToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(BotHandlers.layer).pipe(Layer.provide(dependencies)),
      ),
    );
    const result = yield* toolkit
      .handle("bot_memory_append", { text: "Remember the release." })
      .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(dependencies));
    expect(result.at(-1)?.result).toMatchObject({
      botId,
      memory: { content: "Prod is fragile.\nRemember the release." },
    });
    expect(appended).toEqual([{ text: "Remember the release.", threadId }]);
  }),
);

it.effect("bot_switch_agent stamps provenance with caller limits and bot_run_list lists runs", () =>
  Effect.gen(function* () {
    const switched: Array<{
      input: BotAgentSwitchServiceInput;
      options: BotService.BotSendOptions | undefined;
    }> = [];
    const listed: Array<BotRunListInput> = [];
    const dependencies = Layer.mergeAll(
      Layer.succeed(McpInvocationContext.McpInvocationContext, clientScope),
      Layer.mock(ThreadManagementService.ThreadManagementService)({}),
      Layer.mock(BotService.BotService)({
        assertToolAllowed: () => Effect.void,
        switchAgent: (input, options) => {
          switched.push({ input, options });
          return Effect.succeed(switchResult);
        },
        listRuns: (input) => {
          listed.push(input);
          return Effect.succeed({ runs: [run] });
        },
      }),
    );
    const toolkit = yield* BotsToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(BotHandlers.layer).pipe(Layer.provide(dependencies)),
      ),
    );
    const call = (name: "bot_switch_agent" | "bot_run_list", params: unknown) =>
      toolkit.handle(name, params as never).pipe(
        Stream.unwrap,
        Stream.runCollect,
        Effect.provide(dependencies),
        Effect.map((results) => results.at(-1)?.result),
      );

    expect(
      yield* call("bot_switch_agent", {
        botId,
        modelSelection: { instanceId: "codex", model: "gpt-5.6" },
        runtimeMode: "auto",
      }),
    ).toEqual(switchResult);
    expect(switched[0]).toMatchObject({
      input: {
        botId,
        createdBy: "agent",
        creationSource: "mcp",
        runtimeMode: "auto",
      },
      options: { modeCeiling: { runtimeMode: "auto-accept-edits", interactionMode: "default" } },
    });

    expect(yield* call("bot_run_list", { botId, limit: 5 })).toEqual({ runs: [run] });
    expect(listed).toEqual([{ botId, limit: 5 }]);
  }),
);

it("advertises the phase 3 bot tools with object input schemas", () => {
  for (const name of [
    "bot_look_around_run",
    "bot_suggestion_create",
    "bot_upkeep_apply",
    "bot_template_create",
    "bot_import_inspect",
    "bot_skill_list",
    "bot_tool_policy_get",
  ] as const) {
    const schema = advertisedJsonSchema(BotsToolkit.tools[name]);
    expect(schema.type).toBe("object");
    expect(schema).not.toHaveProperty("not");
  }
});

it.effect(
  "phase 3 bot tools forward inputs, default model suggestions, and map policy denials",
  () =>
    Effect.gen(function* () {
      const checks: Array<{
        readonly botId?: BotId;
        readonly threadId?: ThreadId;
        readonly toolName?: string;
        readonly capability: string;
        readonly write: boolean;
      }> = [];
      const lookAround: Array<BotLookAroundRunInput> = [];
      const suggestions: Array<BotSuggestionCreateInput> = [];
      const upkeep: Array<BotUpkeepApplyInput> = [];
      const skillLists: Array<BotSkillListInput> = [];
      const policyGets: Array<BotToolPolicyGetInput> = [];
      const imports: Array<BotImportInspectInput> = [];
      let denial: BotError | null = null;
      const dependencies = Layer.mergeAll(
        Layer.succeed(McpInvocationContext.McpInvocationContext, clientScope),
        Layer.mock(ThreadManagementService.ThreadManagementService)({}),
        Layer.mock(BotService.BotService)({
          assertToolAllowed: (input) => {
            checks.push(input);
            return denial === null ? Effect.void : Effect.fail(denial);
          },
          runLookAround: (input) => {
            lookAround.push(input);
            return Effect.succeed({
              botId,
              status: "succeeded",
              suggestionIds: [],
              readOnly: {
                mode: "server-read-only",
                enforcedBy: "test",
                constraints: [],
              },
            } as never);
          },
          createSuggestion: (input) => {
            suggestions.push(input);
            return Effect.succeed({
              suggestion: {
                id: BotItemId.make("suggestion-1"),
                botId,
                title: input.title,
                summary: input.summary,
                evidence: input.evidence ?? [],
                suggestedAction: input.suggestedAction,
                status: "new",
                source: input.source,
                createdAt: "2026-11-01T00:00:00.000Z",
                updatedAt: "2026-11-01T00:00:00.000Z",
              },
            } as never);
          },
          applyUpkeepProposal: (input) => {
            upkeep.push(input);
            return Effect.succeed({ botId, status: "succeeded", applied: true } as never);
          },
          listSkills: (input) => {
            skillLists.push(input);
            return Effect.succeed({
              botId,
              revision: 1,
              manifestHash: "hash",
              skills: [],
            } as never);
          },
          getToolPolicy: (input) => {
            policyGets.push(input);
            return Effect.succeed({
              botId,
              policy: { mode: "inherit" },
              effective: {
                mode: "inherit",
                readOnly: false,
                allowedCapabilities: [],
                deniedCapabilities: [],
              },
              enforcement: { enforced: ["handler"], sandboxDependent: ["provider"] },
            } as never);
          },
          inspectImport: (input) => {
            imports.push(input);
            return Effect.succeed({
              sourcePath: input.path,
              layout: "orca",
              files: [],
              tasks: [],
              skipped: [],
              warnings: [],
              planHash: "plan-hash",
              untrusted: true,
              requiresConfirmation: true,
            } as never);
          },
        }),
      );
      const toolkit = yield* BotsToolkit.pipe(
        Effect.provide(
          McpToolAccess.HandlersLayer.layer(BotHandlers.layer).pipe(Layer.provide(dependencies)),
        ),
      );
      const call = <
        Name extends
          | "bot_look_around_run"
          | "bot_suggestion_create"
          | "bot_upkeep_apply"
          | "bot_skill_list"
          | "bot_tool_policy_get"
          | "bot_import_inspect",
      >(
        name: Name,
        params: unknown,
      ) =>
        toolkit.handle(name, params as never).pipe(
          Stream.unwrap,
          Stream.runCollect,
          Effect.provide(dependencies),
          Effect.map((results) => results.at(-1)?.result),
        );

      expect(yield* call("bot_look_around_run", { botId, trigger: "manual" })).toMatchObject({
        botId,
        status: "succeeded",
        readOnly: { mode: "server-read-only" },
      });
      expect(lookAround).toEqual([{ botId, trigger: "manual" }]);
      expect(checks[0]).toMatchObject({
        botId,
        toolName: "bot_look_around_run",
        capability: "look_around",
        write: true,
      });

      expect(
        yield* call("bot_suggestion_create", {
          botId,
          title: "Triage",
          summary: "Summary",
          suggestedAction: "Do it",
        }),
      ).toMatchObject({ suggestion: { source: "model", title: "Triage" } });
      expect(suggestions[0]).toMatchObject({
        botId,
        title: "Triage",
        source: "model",
      });
      expect(checks[1]).toMatchObject({
        botId,
        toolName: "bot_suggestion_create",
        capability: "suggestions",
        write: true,
      });

      expect(yield* call("bot_upkeep_apply", { botId, content: "Memory" })).toEqual({
        botId,
        status: "succeeded",
        applied: true,
      });
      expect(upkeep).toEqual([{ botId, content: "Memory" }]);
      expect(checks[2]).toMatchObject({
        botId,
        toolName: "bot_upkeep_apply",
        capability: "memory_upkeep",
        write: true,
      });

      expect(yield* call("bot_skill_list", { botId })).toEqual({
        botId,
        revision: 1,
        manifestHash: "hash",
        skills: [],
      });
      expect(skillLists).toEqual([{ botId }]);
      expect(checks[3]).toMatchObject({
        botId,
        toolName: "bot_skill_list",
        capability: "skills",
        write: false,
      });

      expect(yield* call("bot_tool_policy_get", { botId })).toMatchObject({
        botId,
        policy: { mode: "inherit" },
      });
      expect(policyGets).toEqual([{ botId }]);
      expect(checks[4]).toMatchObject({
        botId,
        toolName: "bot_tool_policy_get",
        capability: "tool_policy",
        write: false,
      });

      expect(yield* call("bot_import_inspect", { path: "/tmp/bot-folder" })).toMatchObject({
        layout: "orca",
        planHash: "plan-hash",
        untrusted: true,
      });
      expect(imports).toEqual([{ path: "/tmp/bot-folder" }]);

      denial = new BotError({ reason: "tool_denied", botId });
      const denied = yield* call("bot_skill_list", { botId });
      expect(denied).toMatchObject({
        code: "capability_denied",
        message: "The bot's tool policy does not allow this action.",
      });
      expect(skillLists).toHaveLength(1);
    }),
);

it.effect("bot_suggestion_convert stamps provenance and applies caller mode limits", () =>
  Effect.gen(function* () {
    const suggestionId = BotSuggestionId.make("suggestion-convert-test");
    const suggestion = {
      id: suggestionId,
      botId,
      title: "Convert me",
      summary: "Summary",
      evidence: [],
      suggestedAction: "Act",
      status: "new",
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
    } as const;
    const checks: Array<{
      readonly botId?: BotId;
      readonly threadId?: ThreadId;
      readonly toolName?: string;
      readonly capability: string;
      readonly write: boolean;
    }> = [];
    const conversions: Array<{
      input: BotSuggestionConvertInput;
      options: BotService.BotSendOptions | undefined;
    }> = [];
    const dependencies = Layer.mergeAll(
      Layer.succeed(McpInvocationContext.McpInvocationContext, clientScope),
      Layer.mock(ThreadManagementService.ThreadManagementService)({}),
      Layer.mock(BotService.BotService)({
        assertToolAllowed: (input) => {
          checks.push(input);
          return Effect.void;
        },
        findSuggestion: () => Effect.succeed(suggestion as never),
        convertSuggestion: (input, options) => {
          conversions.push({ input, options });
          return Effect.succeed({ suggestion } as never);
        },
      }),
    );
    const toolkit = yield* BotsToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(BotHandlers.layer).pipe(Layer.provide(dependencies)),
      ),
    );
    yield* toolkit
      .handle("bot_suggestion_convert", { suggestionId, target: "thread" } as never)
      .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(dependencies));

    expect(conversions).toHaveLength(1);
    expect(conversions[0]).toMatchObject({
      input: { suggestionId, target: "thread" },
      options: {
        modeCeiling: { runtimeMode: "auto-accept-edits", interactionMode: "default" },
        createdBy: "agent",
        creationSource: "mcp",
      },
    });
    expect(checks).toEqual([
      {
        botId,
        toolName: "bot_suggestion_convert",
        capability: "suggestions",
        write: true,
      },
    ]);
  }),
);

it.effect(
  "bot threads cannot change policy or import folders, and caller policies are enforced",
  () =>
    Effect.gen(function* () {
      const checks: Array<{
        readonly botId?: BotId;
        readonly threadId?: ThreadId;
        readonly toolName?: string;
        readonly capability: string;
        readonly write: boolean;
      }> = [];
      const policySets: Array<unknown> = [];
      const imports: Array<unknown> = [];
      const dependencies = Layer.mergeAll(
        Layer.succeed(McpInvocationContext.McpInvocationContext, threadScope),
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadShell: (id) =>
            Effect.succeed(id === threadId ? liveThreadShell(threadId) : null),
        }),
        Layer.mock(BotService.BotService)({
          threadBotId: (id) => Effect.succeed(id === threadId ? botId : null),
          assertToolAllowed: (input) => {
            checks.push(input);
            return Effect.void;
          },
          setToolPolicy: (input) => {
            policySets.push(input);
            return Effect.succeed({} as never);
          },
          inspectImport: (input) => {
            imports.push(input);
            return Effect.succeed({} as never);
          },
          send: () => Effect.succeed(sendResult),
        }),
      );
      const toolkit = yield* BotsToolkit.pipe(
        Effect.provide(
          McpToolAccess.HandlersLayer.layer(BotHandlers.layer).pipe(Layer.provide(dependencies)),
        ),
      );
      const call = (
        name: "bot_tool_policy_set" | "bot_import_inspect" | "bot_send",
        params: unknown,
      ) =>
        toolkit.handle(name, params as never).pipe(
          Stream.unwrap,
          Stream.runCollect,
          Effect.provide(dependencies),
          Effect.map((results) => results.at(-1)?.result),
        );

      expect(
        yield* call("bot_tool_policy_set", { botId, policy: { mode: "inherit" } }),
      ).toMatchObject({ code: "capability_denied" });
      expect(yield* call("bot_import_inspect", { path: "/tmp/bot-folder" })).toMatchObject({
        code: "capability_denied",
      });
      expect(policySets).toHaveLength(0);
      expect(imports).toHaveLength(0);

      yield* call("bot_send", { botId, text: "Hello" });
      expect(checks).toEqual([
        {
          threadId,
          toolName: "bot_send",
          capability: "messaging",
          write: true,
        },
        {
          botId,
          threadId,
          toolName: "bot_send",
          capability: "messaging",
          write: true,
        },
      ]);
    }),
);

const groupNow = "2026-11-01T00:00:00.000Z";
const groupIdA = BotGroupId.make("group-toolkit-a");
const groupIdB = BotGroupId.make("group-toolkit-b");
const roomId = BotGroupRoomId.make("room-toolkit");
const groupA: BotGroup = {
  id: groupIdA,
  name: "Crew A",
  homeProjectId: projectId,
  memberBotIds: [botId],
  settings: { mentionOnly: true, quietByDefault: true },
  createdAt: groupNow,
  updatedAt: groupNow,
};
const groupB: BotGroup = {
  id: groupIdB,
  name: "Crew B",
  homeProjectId: projectId,
  memberBotIds: [],
  settings: { mentionOnly: true, quietByDefault: true },
  createdAt: groupNow,
  updatedAt: groupNow,
};
const groupItem: BotGroupItem = {
  id: BotGroupItemId.make("group-item-toolkit"),
  groupId: groupIdA,
  title: "Shared item",
  body: "",
  status: "open",
  suggestedReplies: [],
  assignee: { kind: "user" },
  createdAt: groupNow,
  updatedAt: groupNow,
};
const groupMessage: BotGroupMessage = {
  id: BotGroupMessageId.make("group-message-toolkit"),
  groupId: groupIdA,
  roomId,
  senderKind: "bot",
  senderBotId: botId,
  text: "Hello room",
  mentionBotIds: [botId],
  targetBotIds: [botId],
  rootMessageId: BotGroupMessageId.make("group-message-toolkit"),
  chainDepth: 1,
  createdAt: groupNow,
};
const groupMessageSendResult: BotGroupMessageSendResult = {
  message: groupMessage,
  deliveries: [],
};
const groupMentionResult: BotGroupMentionResult = groupMessageSendResult;

it("advertises group tools with object input schemas and keeps group mention hidden from outside clients", () => {
  for (const name of [
    "bot_group_list",
    "bot_group_get",
    "bot_group_create",
    "bot_group_update",
    "bot_group_delete",
    "bot_group_member_add",
    "bot_group_member_remove",
    "bot_group_room_list",
    "bot_group_room_create",
    "bot_group_room_delete",
    "bot_group_message_send",
    "bot_group_messages",
    "bot_group_mention",
    "bot_group_item_list",
    "bot_group_item_upsert",
    "bot_group_item_delete",
    "bot_group_item_handoff",
  ] as const) {
    const schema = advertisedJsonSchema(BotsToolkit.tools[name]);
    expect(schema.type).toBe("object");
    expect(schema).not.toHaveProperty("not");
  }
  expect(
    Context.getOrUndefined(BotsToolkit.tools.bot_group_mention.annotations, McpSchema.EnabledWhen),
  ).toBe(McpInvocationContext.hiddenFromOutsideClients);
});

it.effect("group tools scope bot callers to membership and deny human-only mutations", () =>
  Effect.gen(function* () {
    const gets: Array<BotGroupId> = [];
    const itemUpserts: Array<unknown> = [];
    const itemLists: Array<unknown> = [];
    const messagesLists: Array<unknown> = [];
    const humanOnlyCalls: Array<string> = [];
    const dependencies = Layer.mergeAll(
      Layer.succeed(McpInvocationContext.McpInvocationContext, threadScope),
      Layer.mock(ThreadManagementService.ThreadManagementService)({
        getThreadShell: (id) => Effect.succeed(id === threadId ? liveThreadShell(threadId) : null),
      }),
      Layer.mock(BotService.BotService)({
        threadBotId: (id) => Effect.succeed(id === threadId ? botId : null),
        assertToolAllowed: () => Effect.void,
      }),
      Layer.mock(BotGroupService.BotGroupService)({
        list: () => Effect.succeed({ groups: [groupA, groupB] }),
        get: (input) => {
          gets.push(input.groupId);
          if (input.groupId === groupIdA) {
            return Effect.succeed({ group: groupA, members: [], rooms: [] });
          }
          if (input.groupId === groupIdB) {
            return Effect.succeed({ group: groupB, members: [], rooms: [] });
          }
          return Effect.fail(new BotError({ reason: "group_not_found" }));
        },
        roomsList: () =>
          Effect.succeed({
            rooms: [
              {
                room: {
                  id: roomId,
                  groupId: groupIdB,
                  name: "Other room",
                  settings: {},
                  createdAt: groupNow,
                  updatedAt: groupNow,
                },
                memberStates: [],
                items: [],
                handoffs: [],
                automations: [],
              },
            ],
          }),
        itemUpsert: (input) => {
          itemUpserts.push(input);
          return Effect.succeed({ item: groupItem });
        },
        itemsList: (input) => {
          itemLists.push(input);
          return Effect.succeed({ items: [groupItem], handoffs: [] });
        },
        messagesList: (input) => {
          messagesLists.push(input);
          return Effect.succeed({ messages: [groupMessage] });
        },
        upsert: () => {
          humanOnlyCalls.push("upsert");
          return Effect.succeed({ group: groupA });
        },
        delete: () => {
          humanOnlyCalls.push("delete");
          return Effect.succeed({ groupId: groupIdA });
        },
        roomDelete: () => {
          humanOnlyCalls.push("roomDelete");
          return Effect.succeed({ roomId });
        },
        sendMessage: () => {
          humanOnlyCalls.push("sendMessage");
          return Effect.succeed(groupMessageSendResult);
        },
      }),
    );
    const toolkit = yield* BotsToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(BotHandlers.layer).pipe(Layer.provide(dependencies)),
      ),
    );
    const call = (
      name:
        | "bot_group_list"
        | "bot_group_get"
        | "bot_group_create"
        | "bot_group_delete"
        | "bot_group_room_delete"
        | "bot_group_message_send"
        | "bot_group_room_list"
        | "bot_group_messages"
        | "bot_group_item_list"
        | "bot_group_item_upsert",
      params: unknown,
    ) =>
      toolkit.handle(name, params as never).pipe(
        Stream.unwrap,
        Stream.runCollect,
        Effect.provide(dependencies),
        Effect.map((results) => results.at(-1)?.result),
      );

    expect(yield* call("bot_group_list", {})).toEqual({ groups: [groupA] });
    expect(yield* call("bot_group_get", { groupId: groupIdA })).toMatchObject({
      group: { id: groupIdA },
    });
    expect(yield* call("bot_group_get", { groupId: groupIdB })).toMatchObject({
      code: "capability_denied",
    });
    expect(
      yield* call("bot_group_get", { groupId: BotGroupId.make("group-missing") }),
    ).toMatchObject({
      code: "invalid_request",
    });

    const createDenied = yield* call("bot_group_create", {
      name: "New group",
      homeProjectId: projectId,
      memberBotIds: [],
    });
    expect(createDenied).toMatchObject({ code: "capability_denied" });
    expect(yield* call("bot_group_delete", { groupId: groupIdA })).toMatchObject({
      code: "capability_denied",
    });
    expect(yield* call("bot_group_room_delete", { roomId })).toMatchObject({
      code: "capability_denied",
    });
    expect(yield* call("bot_group_message_send", { roomId, text: "Hi" })).toMatchObject({
      code: "capability_denied",
    });
    expect(humanOnlyCalls).toEqual([]);

    expect(yield* call("bot_group_room_list", { groupId: groupIdB })).toMatchObject({
      code: "capability_denied",
    });
    expect(yield* call("bot_group_item_list", { groupId: groupIdB })).toMatchObject({
      code: "capability_denied",
    });
    expect(itemLists).toEqual([]);
    expect(yield* call("bot_group_item_list", { groupId: groupIdA })).toEqual({
      items: [groupItem],
      handoffs: [],
    });
    expect(itemLists).toEqual([{ groupId: groupIdA }]);
    expect(yield* call("bot_group_room_list", { groupId: groupIdA })).toEqual({
      rooms: [
        {
          room: {
            id: roomId,
            groupId: groupIdB,
            name: "Other room",
            settings: {},
            createdAt: groupNow,
            updatedAt: groupNow,
          },
          memberStates: [],
          items: [],
          handoffs: [],
          automations: [],
        },
      ],
    });
    expect(yield* call("bot_group_messages", { roomId })).toMatchObject({
      code: "capability_denied",
    });
    expect(messagesLists).toEqual([]);
    expect(
      yield* call("bot_group_item_upsert", {
        groupId: groupIdA,
        title: "Shared item",
        status: "open",
      }),
    ).toEqual({ item: groupItem });
    expect(itemUpserts[0]).toMatchObject({
      groupId: groupIdA,
      title: "Shared item",
      status: "open",
      createdBy: "agent",
      creationSource: "mcp",
    });
  }),
);

it.effect("bot_group_mention acts for the calling thread with provenance and caller limits", () =>
  Effect.gen(function* () {
    const mentioned: Array<{
      input: BotGroupMentionServiceInput;
      options: BotService.BotSendOptions | undefined;
    }> = [];
    const state = { error: null as BotError | null };
    const dependencies = Layer.mergeAll(
      Layer.succeed(McpInvocationContext.McpInvocationContext, threadScope),
      Layer.mock(ThreadManagementService.ThreadManagementService)({
        getThreadShell: (id) => Effect.succeed(id === threadId ? liveThreadShell(threadId) : null),
      }),
      Layer.mock(BotService.BotService)({
        threadBotId: (id) => Effect.succeed(id === threadId ? botId : null),
        assertToolAllowed: () => Effect.void,
      }),
      Layer.mock(BotGroupService.BotGroupService)({
        mentionFromBot: (input, options) => {
          mentioned.push({ input, options });
          return state.error === null
            ? Effect.succeed(groupMentionResult)
            : Effect.fail(state.error);
        },
      }),
    );
    const toolkit = yield* BotsToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(BotHandlers.layer).pipe(Layer.provide(dependencies)),
      ),
    );
    const call = (params: unknown) =>
      toolkit.handle("bot_group_mention", params as never).pipe(
        Stream.unwrap,
        Stream.runCollect,
        Effect.provide(dependencies),
        Effect.map((results) => results.at(-1)?.result),
      );

    expect(
      yield* call({
        roomId,
        text: "Hello room",
        mentionBotIds: [botId],
        clientRequestId: "mention-1",
      }),
    ).toEqual(groupMentionResult);
    expect(mentioned[0]).toMatchObject({
      input: {
        roomId,
        text: "Hello room",
        mentionBotIds: [botId],
        clientRequestId: "mention-1",
        callerThreadId: threadId,
        createdBy: "agent",
        creationSource: "mcp",
      },
      options: { modeCeiling: { runtimeMode: "full-access", interactionMode: "default" } },
    });

    state.error = new BotError({ reason: "run_cancelled", botId });
    expect(yield* call({ roomId, text: "Again", mentionBotIds: [botId] })).toMatchObject({
      code: "capability_denied",
      message: "The bot run was cancelled.",
    });
    state.error = new BotError({ reason: "mention_budget_exceeded", botId });
    expect(yield* call({ roomId, text: "Budget", mentionBotIds: [botId] })).toMatchObject({
      code: "invalid_request",
      message: "The group mention turn budget for this message is exhausted.",
    });
  }),
);

it.effect(
  "human callers list all groups and reach human-only group actions with MCP provenance",
  () =>
    Effect.gen(function* () {
      const upserts: Array<BotGroupUpsertServiceInput> = [];
      const sends: Array<unknown> = [];
      const state = { error: null as BotError | null };
      const dependencies = Layer.mergeAll(
        Layer.succeed(McpInvocationContext.McpInvocationContext, clientScope),
        Layer.mock(ThreadManagementService.ThreadManagementService)({}),
        Layer.mock(BotService.BotService)({
          threadBotId: () => Effect.succeed(null),
          assertToolAllowed: () => Effect.void,
        }),
        Layer.mock(BotGroupService.BotGroupService)({
          list: () => Effect.succeed({ groups: [groupA, groupB] }),
          get: () =>
            state.error === null
              ? Effect.succeed({ group: groupA, members: [], rooms: [] })
              : Effect.fail(state.error),
          upsert: (input) => {
            upserts.push(input);
            return Effect.succeed({ group: groupA });
          },
          sendMessage: (input) => {
            sends.push(input);
            return Effect.succeed(groupMessageSendResult);
          },
          delete: () =>
            state.error === null ? Effect.succeed({ groupId: groupIdA }) : Effect.fail(state.error),
        }),
      );
      const toolkit = yield* BotsToolkit.pipe(
        Effect.provide(
          McpToolAccess.HandlersLayer.layer(BotHandlers.layer).pipe(Layer.provide(dependencies)),
        ),
      );
      const call = (
        name:
          | "bot_group_list"
          | "bot_group_create"
          | "bot_group_message_send"
          | "bot_group_get"
          | "bot_group_delete",
        params: unknown,
      ) =>
        toolkit.handle(name, params as never).pipe(
          Stream.unwrap,
          Stream.runCollect,
          Effect.provide(dependencies),
          Effect.map((results) => results.at(-1)?.result),
        );

      expect(yield* call("bot_group_list", {})).toEqual({ groups: [groupA, groupB] });
      expect(
        yield* call("bot_group_create", {
          name: "Crew A",
          homeProjectId: projectId,
          memberBotIds: [botId],
        }),
      ).toEqual({ group: groupA });
      expect(upserts[0]).toMatchObject({
        name: "Crew A",
        homeProjectId: projectId,
        memberBotIds: [botId],
        createdBy: "agent",
        creationSource: "mcp",
      });
      expect(yield* call("bot_group_message_send", { roomId, text: "Hello room" })).toEqual(
        groupMessageSendResult,
      );
      expect(sends).toEqual([{ roomId, text: "Hello room" }]);

      expect(yield* call("bot_group_get", { groupId: groupIdA })).toMatchObject({
        group: { id: groupIdA },
      });
      state.error = new BotError({ reason: "group_not_found" });
      expect(yield* call("bot_group_get", { groupId: groupIdA })).toMatchObject({
        code: "invalid_request",
      });
      state.error = new BotError({ reason: "storage", cause: "boom" });
      expect(yield* call("bot_group_delete", { groupId: groupIdA })).toMatchObject({
        code: "orchestration_error",
      });
    }),
);

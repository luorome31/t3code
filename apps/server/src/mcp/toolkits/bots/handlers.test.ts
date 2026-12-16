import { expect, it } from "@effect/vitest";
import {
  BotError,
  BotId,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type Bot,
  type BotHomeFile,
  type BotSendResult,
  type BotSendServiceInput,
  type BotThreadAssociation,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { advertisedJsonSchema } from "../../advertisedJsonSchema.ts";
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

it.effect("bot_memory_append acts for the calling thread", () =>
  Effect.gen(function* () {
    const appended: Array<{ botId?: BotId; text: string; threadId?: ThreadId }> = [];
    const dependencies = Layer.mergeAll(
      Layer.succeed(McpInvocationContext.McpInvocationContext, threadScope),
      Layer.mock(ThreadManagementService.ThreadManagementService)({
        getThreadShell: (id) => Effect.succeed(id === threadId ? liveThreadShell(threadId) : null),
      }),
      Layer.mock(BotService.BotService)({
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

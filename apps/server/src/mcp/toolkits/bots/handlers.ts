import { OrchestratorMcpFailure, type BotError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as BotService from "../../../bots/BotService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { readCaller } from "../../threadAccess.ts";
import { BotsToolkit } from "./tools.ts";

const botFailure = (error: BotError) =>
  new OrchestratorMcpFailure({
    code:
      error.reason === "storage" ||
      error.reason === "send_failed" ||
      error.reason === "agent_switch_failed" ||
      error.reason === "not_found"
        ? "orchestration_error"
        : error.reason === "not_bot_thread" || error.reason === "mode_ceiling"
          ? "capability_denied"
          : "invalid_request",
    message: error.message,
  });

const handlers = {
  bot_list: McpToolAccess.reads(() =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      return yield* bots.list().pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_get: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      return yield* bots.get(input.botId).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_send: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const caller = yield* readCaller();
      const bots = yield* BotService.BotService;
      return yield* bots
        .send(
          {
            ...input,
            createdBy: "agent",
            creationSource: "mcp",
          },
          { modeCeiling: caller.limits },
        )
        .pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_switch_agent: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const caller = yield* readCaller();
      const bots = yield* BotService.BotService;
      return yield* bots
        .switchAgent(
          {
            ...input,
            createdBy: "agent",
            creationSource: "mcp",
          },
          { modeCeiling: caller.limits },
        )
        .pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_run_list: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      return yield* bots.listRuns(input).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_memory_append: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const caller = yield* McpInvocationContext.requireThreadScope(scope, "bot_memory_append");
      const bots = yield* BotService.BotService;
      return yield* bots
        .appendMemoryForThread({ ...input, threadId: caller.thread.threadId })
        .pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_item_list: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      return yield* bots.listItems(input).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_item_upsert: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      return yield* bots
        .upsertItem({ ...input, createdBy: "agent", creationSource: "mcp" })
        .pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_item_handoff: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      return yield* bots.handoffItem(input).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_mention: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const caller = yield* readCaller();
      if (caller.caller !== undefined && caller.caller.id !== input.sourceThreadId) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "sourceThreadId must be the calling thread.",
        });
      }
      const bots = yield* BotService.BotService;
      return yield* bots
        .mention(
          { ...input, createdBy: "agent", creationSource: "mcp" },
          { modeCeiling: caller.limits },
        )
        .pipe(Effect.mapError(botFailure));
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof BotsToolkit.tools>;

export const layer = McpToolAccess.toLayer(BotsToolkit, handlers);

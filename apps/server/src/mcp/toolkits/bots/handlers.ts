import {
  OrchestratorMcpFailure,
  type BotError,
  type BotGroupId,
  type BotId,
  type BotToolCapability,
  type ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as BotGroupService from "../../../bots/BotGroupService.ts";
import * as BotService from "../../../bots/BotService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { resolveInteractionMode, resolveRuntimeMode } from "../../delegatedTaskModes.ts";
import {
  assertFullAccess,
  assertLiveCaller,
  readCaller,
  resolveProjectId,
} from "../../threadAccess.ts";
import { BotsToolkit } from "./tools.ts";

const botFailure = (error: BotError) =>
  new OrchestratorMcpFailure({
    code:
      error.reason === "storage" ||
      error.reason === "send_failed" ||
      error.reason === "agent_switch_failed" ||
      error.reason === "not_found" ||
      error.reason === "suggestion_not_found" ||
      error.reason === "skill_not_found" ||
      error.reason === "template_not_found"
        ? "orchestration_error"
        : error.reason === "not_bot_thread" ||
            error.reason === "mode_ceiling" ||
            error.reason === "tool_denied" ||
            error.reason === "bots_disabled" ||
            error.reason === "member_removed" ||
            error.reason === "not_group_member" ||
            error.reason === "run_cancelled"
          ? "capability_denied"
          : "invalid_request",
    message: error.message,
  });

const assertBotTool = Effect.fn("botsMcp.assertBotTool")(function* (
  target: {
    readonly botId?: BotId | undefined;
    readonly threadId?: ThreadId | undefined;
  },
  toolName: string,
  capability: BotToolCapability,
  write: boolean,
) {
  const bots = yield* BotService.BotService;
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const scopeThreadId = scope.thread?.threadId;
  if (scopeThreadId !== undefined) {
    yield* bots
      .assertToolAllowed({
        threadId: scopeThreadId,
        toolName,
        capability,
        write,
      })
      .pipe(Effect.mapError(botFailure));
  }
  if (target.botId !== undefined) {
    yield* bots
      .assertToolAllowed({
        botId: target.botId,
        ...(scopeThreadId === undefined ? {} : { threadId: scopeThreadId }),
        toolName,
        capability,
        write,
      })
      .pipe(Effect.mapError(botFailure));
    return;
  }
  const threadId = target.threadId ?? scopeThreadId;
  if (threadId !== undefined && !(scopeThreadId !== undefined && threadId === scopeThreadId)) {
    yield* bots
      .assertToolAllowed({
        threadId,
        toolName,
        capability,
        write,
      })
      .pipe(Effect.mapError(botFailure));
  }
});

const callerItemSourceThread = Effect.fn("botsMcp.callerItemSourceThread")(function* (
  requested: ThreadId | undefined,
) {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const threadId = scope.thread?.threadId;
  if (threadId === undefined) return requested;
  if (requested !== undefined && requested !== threadId) {
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: "sourceThreadId must be the calling thread.",
    });
  }
  return threadId;
});

const callerBotId = Effect.fn("botsMcp.callerBotId")(function* () {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const threadId = scope.thread?.threadId;
  if (threadId === undefined) return null;
  const bots = yield* BotService.BotService;
  return yield* bots.threadBotId(threadId).pipe(Effect.mapError(botFailure));
});

const assertHumanCaller = Effect.fn("botsMcp.assertHumanCaller")(function* (action: string) {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  if (scope.thread !== undefined) {
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: `${action} is only available to user MCP clients, not agent threads.`,
    });
  }
});

const assertUpkeepBotOwner = Effect.fn("botsMcp.assertUpkeepBotOwner")(function* (botId: BotId) {
  const caller = yield* callerBotId();
  if (caller !== null && caller !== botId) {
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: "A bot thread can only manage memory upkeep for its own bot.",
    });
  }
});

const resolveOptionalBotId = Effect.fn("botsMcp.resolveOptionalBotId")(function* (input: {
  readonly botId?: BotId | undefined;
  readonly bot?: string | undefined;
}) {
  if (input.bot === undefined) return input.botId;
  const bots = yield* BotService.BotService;
  const resolved = yield* bots.resolveBot(input.bot).pipe(Effect.mapError(botFailure));
  if (input.botId !== undefined && input.botId !== resolved.id) {
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: "botId and bot refer to different bots.",
    });
  }
  return resolved.id;
});

const resolveRequiredBotId = Effect.fn("botsMcp.resolveRequiredBotId")(function* (
  input: {
    readonly botId?: BotId | undefined;
    readonly bot?: string | undefined;
  },
  labels: { readonly id: string; readonly ref: string } = { id: "botId", ref: "bot" },
) {
  const resolved = yield* resolveOptionalBotId(input);
  if (resolved === undefined) {
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: `Provide ${labels.id} or ${labels.ref}.`,
    });
  }
  return resolved;
});

const resolveBotIdList = Effect.fn("botsMcp.resolveBotIdList")(function* (input: {
  readonly botIds?: ReadonlyArray<BotId> | undefined;
  readonly refs?: ReadonlyArray<string> | undefined;
}) {
  if (input.refs === undefined) return input.botIds;
  const bots = yield* BotService.BotService;
  const resolved = yield* Effect.forEach(
    input.refs,
    (reference) =>
      bots.resolveBot(reference).pipe(
        Effect.map((bot) => bot.id),
        Effect.mapError(botFailure),
      ),
    { concurrency: 1 },
  );
  return [...new Set([...(input.botIds ?? []), ...resolved])];
});

const scopedBotFilter = Effect.fn("botsMcp.scopedBotFilter")(function* (requested?: BotId) {
  const caller = yield* callerBotId();
  const botId = requested ?? caller ?? undefined;
  return { callerBotId: caller, botId };
});

const groupService = Effect.fn("botsMcp.groupService")(function* () {
  const option = yield* Effect.serviceOption(BotGroupService.BotGroupService);
  if (Option.isNone(option)) {
    return yield* new OrchestratorMcpFailure({
      code: "orchestration_error",
      message: "Bot groups are unavailable in this environment.",
    });
  }
  return option.value;
});

const assertGroupMembership = Effect.fn("botsMcp.assertGroupMembership")(function* (
  groupId: BotGroupId | undefined,
  toolName: string,
  capability: BotToolCapability | ReadonlyArray<BotToolCapability>,
  write: boolean,
) {
  for (const required of typeof capability === "string" ? [capability] : capability) {
    yield* assertBotTool({}, toolName, required, write);
  }
  const caller = yield* callerBotId();
  if (caller === null) return;
  if (groupId === undefined) {
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: "A bot caller must specify the groupId of a group it belongs to.",
    });
  }
  const groups = yield* groupService();
  const result = yield* groups.get({ groupId }).pipe(Effect.mapError(botFailure));
  if (!result.group.memberBotIds.includes(caller)) {
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: "The calling bot is not a member of this group.",
    });
  }
});

const assertRoomMembershipForBot = Effect.fn("botsMcp.assertRoomMembershipForBot")(function* (
  roomId: string,
  toolName: string,
  capability: BotToolCapability,
  write: boolean,
) {
  yield* assertBotTool({}, toolName, capability, write);
  const caller = yield* callerBotId();
  if (caller === null) return;
  const groups = yield* groupService();
  const views = yield* groups.roomsList({}).pipe(Effect.mapError(botFailure));
  const view = views.rooms.find((room) => room.room.id === roomId);
  if (view === undefined) {
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: "The bot group room was not found.",
    });
  }
  const group = yield* groups.get({ groupId: view.room.groupId }).pipe(Effect.mapError(botFailure));
  if (!group.group.memberBotIds.includes(caller)) {
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: "The calling bot is not a member of this group.",
    });
  }
});

const handlers = {
  bot_list: McpToolAccess.reads(() =>
    Effect.gen(function* () {
      yield* assertBotTool({}, "bot_list", "threads", false);
      const bots = yield* BotService.BotService;
      return yield* bots.list().pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_get: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const botId = yield* resolveRequiredBotId(input);
      yield* assertBotTool({ botId }, "bot_get", "threads", false);
      const bots = yield* BotService.BotService;
      return yield* bots.get(botId).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_send: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const { bot: _bot, ...rest } = input;
      const botId = yield* resolveRequiredBotId(input);
      yield* assertBotTool({ botId }, "bot_send", "messaging", true);
      const caller = yield* readCaller();
      const bots = yield* BotService.BotService;
      return yield* bots
        .send(
          {
            ...rest,
            botId,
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
      const { bot: _bot, ...rest } = input;
      const botId = yield* resolveRequiredBotId(input);
      yield* assertBotTool({ botId }, "bot_switch_agent", "messaging", true);
      const caller = yield* readCaller();
      const bots = yield* BotService.BotService;
      return yield* bots
        .switchAgent(
          {
            ...rest,
            botId,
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
      const { bot: _bot, ...rest } = input;
      const requestedBotId = yield* resolveOptionalBotId(input);
      const { callerBotId: caller, botId } = yield* scopedBotFilter(requestedBotId);
      yield* assertBotTool(botId === undefined ? {} : { botId }, "bot_run_list", "threads", false);
      const bots = yield* BotService.BotService;
      const effectiveBotId = requestedBotId ?? (caller !== null ? caller : undefined);
      return yield* bots
        .listRuns(effectiveBotId === undefined ? rest : { ...rest, botId: effectiveBotId })
        .pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_memory_append: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const caller = yield* McpInvocationContext.requireThreadScope(scope, "bot_memory_append");
      yield* assertBotTool(
        { threadId: caller.thread.threadId },
        "bot_memory_append",
        "memory_upkeep",
        true,
      );
      const bots = yield* BotService.BotService;
      return yield* bots
        .appendMemoryForThread({ ...input, threadId: caller.thread.threadId })
        .pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_item_list: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const { callerBotId: caller, botId } = yield* scopedBotFilter(input.botId);
      yield* assertBotTool(botId === undefined ? {} : { botId }, "bot_item_list", "items", false);
      const bots = yield* BotService.BotService;
      return yield* bots
        .listItems(
          input.botId === undefined && caller !== null ? { ...input, botId: caller } : input,
        )
        .pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_item_upsert: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      yield* assertBotTool({ botId: input.botId }, "bot_item_upsert", "items", true);
      const sourceThreadId = yield* callerItemSourceThread(input.sourceThreadId);
      const bots = yield* BotService.BotService;
      return yield* bots
        .upsertItem({
          ...input,
          ...(sourceThreadId === undefined ? {} : { sourceThreadId }),
          createdBy: "agent",
          creationSource: "mcp",
        })
        .pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_item_handoff: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const { targetBot: _targetBot, ...rest } = input;
      const targetBotId = yield* resolveOptionalBotId({
        botId: input.targetBotId,
        bot: input.targetBot,
      });
      const bots = yield* BotService.BotService;
      const item = yield* bots.findItem(input.itemId).pipe(Effect.mapError(botFailure));
      yield* assertBotTool(
        item === null ? {} : { botId: item.botId },
        "bot_item_handoff",
        "items",
        true,
      );
      if (targetBotId !== undefined && (item === null || targetBotId !== item.botId)) {
        yield* assertBotTool({ botId: targetBotId }, "bot_item_handoff", "messaging", true);
      }
      const caller = yield* readCaller();
      return yield* bots
        .handoffItem(targetBotId === undefined ? rest : { ...rest, targetBotId }, {
          modeCeiling: caller.limits,
          createdBy: "agent",
          creationSource: "mcp",
        })
        .pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_mention: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const { targetBot: _targetBot, ...rest } = input;
      const targetBotId = yield* resolveRequiredBotId(
        { botId: input.targetBotId, bot: input.targetBot },
        { id: "targetBotId", ref: "targetBot" },
      );
      yield* assertBotTool({ botId: targetBotId }, "bot_mention", "messaging", true);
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
          { ...rest, targetBotId, createdBy: "agent", creationSource: "mcp" },
          { modeCeiling: caller.limits },
        )
        .pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_dispatch_work: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const caller = yield* McpInvocationContext.requireThreadScope(scope, "bot_dispatch_work");
      yield* assertBotTool(
        { threadId: caller.thread.threadId },
        "bot_dispatch_work",
        "threads",
        true,
      );
      const invocation = yield* readCaller();
      const bots = yield* BotService.BotService;
      const result = yield* bots
        .dispatchWork(
          {
            ...input,
            callerThreadId: caller.thread.threadId,
            createdBy: "agent",
            creationSource: "mcp",
          },
          { modeCeiling: invocation.limits },
        )
        .pipe(Effect.mapError(botFailure));
      return {
        ...result,
        link: McpInvocationContext.threadLinkFor(caller, result.threadId, input.title),
      };
    }),
  ),
  bot_look_around_get: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const botId = yield* resolveRequiredBotId(input);
      yield* assertBotTool({ botId }, "bot_look_around_get", "look_around", false);
      const bots = yield* BotService.BotService;
      return yield* bots.getLookAround({ botId }).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_look_around_set: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const { bot: _bot, ...rest } = input;
      const botId = yield* resolveRequiredBotId(input);
      yield* assertBotTool({ botId }, "bot_look_around_set", "look_around", true);
      const bots = yield* BotService.BotService;
      return yield* bots.setLookAround({ ...rest, botId }).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_look_around_run: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const { bot: _bot, ...rest } = input;
      const botId = yield* resolveRequiredBotId(input);
      yield* assertBotTool({ botId }, "bot_look_around_run", "look_around", true);
      const bots = yield* BotService.BotService;
      return yield* bots.runLookAround({ ...rest, botId }).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_suggestion_list: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const { bot: _bot, ...rest } = input;
      const requestedBotId = yield* resolveOptionalBotId(input);
      const { callerBotId: caller, botId } = yield* scopedBotFilter(requestedBotId);
      yield* assertBotTool(
        botId === undefined ? {} : { botId },
        "bot_suggestion_list",
        "suggestions",
        false,
      );
      const bots = yield* BotService.BotService;
      const effectiveBotId = requestedBotId ?? (caller !== null ? caller : undefined);
      return yield* bots
        .listSuggestions(effectiveBotId === undefined ? rest : { ...rest, botId: effectiveBotId })
        .pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_suggestion_create: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const { bot: _bot, ...rest } = input;
      const botId = yield* resolveRequiredBotId(input);
      yield* assertBotTool({ botId }, "bot_suggestion_create", "suggestions", true);
      const bots = yield* BotService.BotService;
      return yield* bots
        .createSuggestion({ ...rest, botId, source: input.source ?? "model" })
        .pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_suggestion_update: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      const suggestion = yield* bots
        .findSuggestion(input.suggestionId)
        .pipe(Effect.mapError(botFailure));
      yield* assertBotTool(
        suggestion === null ? {} : { botId: suggestion.botId },
        "bot_suggestion_update",
        "suggestions",
        true,
      );
      return yield* bots.updateSuggestion(input).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_suggestion_dismiss: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const bots = yield* BotService.BotService;
      const suggestion = yield* bots
        .findSuggestion(input.suggestionId)
        .pipe(Effect.mapError(botFailure));
      yield* assertBotTool(
        suggestion === null ? {} : { botId: suggestion.botId },
        "bot_suggestion_dismiss",
        "suggestions",
        true,
      );
      return yield* bots.dismissSuggestion(input).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_suggestion_convert: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      yield* assertBotTool({}, "bot_suggestion_convert", "suggestions", true);
      const bots = yield* BotService.BotService;
      const suggestion = yield* bots
        .findSuggestion(input.suggestionId)
        .pipe(Effect.mapError(botFailure));
      if (suggestion !== null) {
        yield* assertBotTool(
          { botId: suggestion.botId },
          "bot_suggestion_convert",
          "suggestions",
          true,
        );
      }
      const caller = yield* readCaller();
      return yield* bots
        .convertSuggestion(input, {
          modeCeiling: caller.limits,
          createdBy: "agent",
          creationSource: "mcp",
        })
        .pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_upkeep_get: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const botId = yield* resolveRequiredBotId(input);
      yield* assertUpkeepBotOwner(botId);
      yield* assertBotTool({ botId }, "bot_upkeep_get", "memory_upkeep", false);
      const bots = yield* BotService.BotService;
      return yield* bots.getUpkeep({ botId }).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_upkeep_set: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const { bot: _bot, ...rest } = input;
      const botId = yield* resolveRequiredBotId(input);
      yield* assertUpkeepBotOwner(botId);
      yield* assertBotTool({ botId }, "bot_upkeep_set", "memory_upkeep", true);
      const bots = yield* BotService.BotService;
      return yield* bots.setUpkeep({ ...rest, botId }).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_upkeep_run: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const { bot: _bot, ...rest } = input;
      const botId = yield* resolveRequiredBotId(input);
      yield* assertUpkeepBotOwner(botId);
      yield* assertBotTool({ botId }, "bot_upkeep_run", "memory_upkeep", true);
      const bots = yield* BotService.BotService;
      return yield* bots.runUpkeep({ ...rest, botId }).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_upkeep_apply: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const { bot: _bot, ...rest } = input;
      const botId = yield* resolveRequiredBotId(input);
      yield* assertUpkeepBotOwner(botId);
      yield* assertBotTool({ botId }, "bot_upkeep_apply", "memory_upkeep", true);
      const bots = yield* BotService.BotService;
      return yield* bots.applyUpkeepProposal({ ...rest, botId }).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_upkeep_undo: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const { bot: _bot, ...rest } = input;
      const botId = yield* resolveRequiredBotId(input);
      yield* assertUpkeepBotOwner(botId);
      yield* assertBotTool({ botId }, "bot_upkeep_undo", "memory_upkeep", true);
      const bots = yield* BotService.BotService;
      return yield* bots.undoUpkeep({ ...rest, botId }).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_template_list: McpToolAccess.reads(() =>
    Effect.gen(function* () {
      yield* assertBotTool({}, "bot_template_list", "templates", false);
      const bots = yield* BotService.BotService;
      return yield* bots.listTemplates({}).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_template_preview: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      yield* assertBotTool({}, "bot_template_preview", "templates", false);
      const bots = yield* BotService.BotService;
      return yield* bots.previewTemplate(input).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_template_create: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      yield* assertBotTool({}, "bot_template_create", "templates", true);
      const bots = yield* BotService.BotService;
      return yield* bots.createFromTemplate(input).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_create: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const callerBot = yield* callerBotId();
      if (callerBot !== null) {
        return yield* new OrchestratorMcpFailure({
          code: "capability_denied",
          message: "Bot threads cannot create new bots.",
        });
      }
      const caller = yield* readCaller();
      yield* assertLiveCaller(caller);
      const homeProjectId = yield* resolveProjectId(caller, input.homeProjectId);
      const modelSelection = input.modelSelection ?? caller.caller?.modelSelection;
      if (modelSelection === undefined) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "Pass modelSelection when calling bot_create outside a T3 thread.",
        });
      }
      const runtimeMode =
        input.runtimeMode === undefined
          ? "approval-required"
          : yield* resolveRuntimeMode(caller.limits.runtimeMode, input.runtimeMode);
      const interactionMode =
        input.interactionMode === undefined
          ? caller.limits.interactionMode
          : yield* resolveInteractionMode(caller.limits.interactionMode, input.interactionMode);
      yield* assertBotTool({}, "bot_create", "templates", true);
      const bots = yield* BotService.BotService;
      return yield* bots
        .createFromScratch({
          ...input,
          homeProjectId,
          modelSelection,
          runtimeMode,
          interactionMode,
          createdBy: caller.scope.thread === undefined ? "user" : "agent",
          creationSource: "mcp",
        })
        .pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_import_inspect: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const { bot: _bot, ...rest } = input;
      yield* assertHumanCaller("Inspecting a local bot folder");
      const caller = yield* readCaller();
      yield* assertFullAccess(
        caller,
        "Inspecting a local bot folder needs a full-access MCP client.",
      );
      const botId = yield* resolveOptionalBotId(input);
      yield* assertBotTool(
        botId === undefined ? {} : { botId },
        "bot_import_inspect",
        "templates",
        false,
      );
      const bots = yield* BotService.BotService;
      return yield* bots
        .inspectImport(botId === undefined ? rest : { ...rest, botId })
        .pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_import_apply: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const { bot: _bot, ...rest } = input;
      yield* assertHumanCaller("Applying a bot folder import");
      const caller = yield* readCaller();
      yield* assertFullAccess(
        caller,
        "Applying a local bot folder import needs a full-access MCP client.",
      );
      const botId = yield* resolveRequiredBotId(input);
      yield* assertBotTool({ botId }, "bot_import_apply", "templates", true);
      const bots = yield* BotService.BotService;
      return yield* bots.applyImport({ ...rest, botId }).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_skill_list: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const botId = yield* resolveRequiredBotId(input);
      yield* assertBotTool({ botId }, "bot_skill_list", "skills", false);
      const bots = yield* BotService.BotService;
      return yield* bots.listSkills({ botId }).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_skill_read: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const { bot: _bot, ...rest } = input;
      const botId = yield* resolveRequiredBotId(input);
      yield* assertBotTool({ botId }, "bot_skill_read", "skills", false);
      const bots = yield* BotService.BotService;
      return yield* bots.readSkill({ ...rest, botId }).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_skill_write: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const { bot: _bot, ...rest } = input;
      const botId = yield* resolveRequiredBotId(input);
      yield* assertBotTool({ botId }, "bot_skill_write", "skills", true);
      const bots = yield* BotService.BotService;
      return yield* bots.writeSkill({ ...rest, botId }).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_skill_delete: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const { bot: _bot, ...rest } = input;
      const botId = yield* resolveRequiredBotId(input);
      yield* assertBotTool({ botId }, "bot_skill_delete", "skills", true);
      const bots = yield* BotService.BotService;
      return yield* bots.deleteSkill({ ...rest, botId }).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_tool_policy_get: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const botId = yield* resolveRequiredBotId(input);
      yield* assertBotTool({ botId }, "bot_tool_policy_get", "tool_policy", false);
      const bots = yield* BotService.BotService;
      return yield* bots.getToolPolicy({ botId }).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_tool_policy_set: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const { bot: _bot, ...rest } = input;
      yield* assertHumanCaller("Changing a bot tool policy");
      const botId = yield* resolveRequiredBotId(input);
      yield* assertBotTool({ botId }, "bot_tool_policy_set", "tool_policy", true);
      const bots = yield* BotService.BotService;
      return yield* bots.setToolPolicy({ ...rest, botId }).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_group_list: McpToolAccess.reads(() =>
    Effect.gen(function* () {
      yield* assertBotTool({}, "bot_group_list", "messaging", false);
      const caller = yield* callerBotId();
      const groups = yield* groupService();
      const result = yield* groups.list().pipe(Effect.mapError(botFailure));
      if (caller === null) return result;
      return {
        groups: result.groups.filter((group) => group.memberBotIds.includes(caller)),
      };
    }),
  ),
  bot_group_get: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      yield* assertGroupMembership(input.groupId, "bot_group_get", "messaging", false);
      const groups = yield* groupService();
      return yield* groups.get(input).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_group_create: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const { members: _members, ...rest } = input;
      yield* assertHumanCaller("Creating a bot group");
      yield* assertBotTool({}, "bot_group_create", "messaging", true);
      const memberBotIds = yield* resolveBotIdList({
        botIds: input.memberBotIds,
        refs: input.members,
      });
      const groups = yield* groupService();
      return yield* groups
        .upsert({
          ...rest,
          ...(memberBotIds === undefined ? {} : { memberBotIds }),
          createdBy: "agent",
          creationSource: "mcp",
        })
        .pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_group_update: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const { members: _members, ...rest } = input;
      yield* assertHumanCaller("Updating a bot group");
      yield* assertBotTool({}, "bot_group_update", "messaging", true);
      const memberBotIds = yield* resolveBotIdList({
        botIds: input.memberBotIds,
        refs: input.members,
      });
      const groups = yield* groupService();
      return yield* groups
        .upsert({
          ...rest,
          ...(memberBotIds === undefined ? {} : { memberBotIds }),
          createdBy: "agent",
          creationSource: "mcp",
        })
        .pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_group_delete: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      yield* assertHumanCaller("Deleting a bot group");
      yield* assertBotTool({}, "bot_group_delete", "messaging", true);
      const groups = yield* groupService();
      return yield* groups.delete(input).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_group_member_add: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const { bot: _bot, ...rest } = input;
      yield* assertHumanCaller("Adding a bot group member");
      yield* assertBotTool({}, "bot_group_member_add", "messaging", true);
      const botId = yield* resolveRequiredBotId(input);
      const groups = yield* groupService();
      return yield* groups.addMember({ ...rest, botId }).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_group_member_remove: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const { bot: _bot, ...rest } = input;
      yield* assertHumanCaller("Removing a bot group member");
      yield* assertBotTool({}, "bot_group_member_remove", "messaging", true);
      const botId = yield* resolveRequiredBotId(input);
      const groups = yield* groupService();
      return yield* groups.removeMember({ ...rest, botId }).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_group_room_list: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      yield* assertGroupMembership(
        input.groupId,
        "bot_group_room_list",
        ["messaging", "items"],
        false,
      );
      const groups = yield* groupService();
      return yield* groups.roomsList(input).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_group_room_create: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      yield* assertHumanCaller("Creating a bot group room");
      yield* assertBotTool({}, "bot_group_room_create", "messaging", true);
      const groups = yield* groupService();
      return yield* groups.roomUpsert(input).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_group_room_delete: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      yield* assertHumanCaller("Deleting a bot group room");
      yield* assertBotTool({}, "bot_group_room_delete", "messaging", true);
      const groups = yield* groupService();
      return yield* groups.roomDelete(input).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_group_message_send: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const { mentions: _mentions, ...rest } = input;
      yield* assertHumanCaller("Sending a bot group room message");
      yield* assertBotTool({}, "bot_group_message_send", "messaging", true);
      const mentionBotIds = yield* resolveBotIdList({
        botIds: input.mentionBotIds,
        refs: input.mentions,
      });
      const caller = yield* readCaller();
      const groups = yield* groupService();
      return yield* groups
        .sendMessage(mentionBotIds === undefined ? rest : { ...rest, mentionBotIds }, {
          modeCeiling: caller.limits,
        })
        .pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_group_messages: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      yield* assertRoomMembershipForBot(input.roomId, "bot_group_messages", "messaging", false);
      const groups = yield* groupService();
      return yield* groups.messagesList(input).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_group_mention: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { mentions: _mentions, ...rest } = input;
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const caller = yield* McpInvocationContext.requireThreadScope(scope, "bot_group_mention");
      yield* assertBotTool(
        { threadId: caller.thread.threadId },
        "bot_group_mention",
        "messaging",
        true,
      );
      const mentionBotIds =
        (yield* resolveBotIdList({
          botIds: input.mentionBotIds,
          refs: input.mentions,
        })) ?? [];
      if (mentionBotIds.length === 0) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "Provide at least one target in mentionBotIds or mentions.",
        });
      }
      const invocation = yield* readCaller();
      const groups = yield* groupService();
      return yield* groups
        .mentionFromBot(
          {
            ...rest,
            mentionBotIds,
            callerThreadId: caller.thread.threadId,
            createdBy: "agent",
            creationSource: "mcp",
          },
          { modeCeiling: invocation.limits },
        )
        .pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_group_item_list: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      yield* assertGroupMembership(input.groupId, "bot_group_item_list", "items", false);
      const groups = yield* groupService();
      return yield* groups.itemsList(input).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_group_item_upsert: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      yield* assertGroupMembership(input.groupId, "bot_group_item_upsert", "items", true);
      const sourceThreadId = yield* callerItemSourceThread(input.sourceThreadId);
      const groups = yield* groupService();
      return yield* groups
        .itemUpsert({
          ...input,
          ...(sourceThreadId === undefined ? {} : { sourceThreadId }),
          createdBy: "agent",
          creationSource: "mcp",
        })
        .pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_group_item_delete: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const caller = yield* callerBotId();
      const groups = yield* groupService();
      if (caller !== null) {
        const item = yield* groups.itemFind(input.itemId).pipe(Effect.mapError(botFailure));
        if (item === null) {
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: "The bot group item was not found.",
          });
        }
        yield* assertGroupMembership(item.groupId, "bot_group_item_delete", "items", true);
      } else {
        yield* assertBotTool({}, "bot_group_item_delete", "items", true);
      }
      return yield* groups.itemDelete(input).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_group_item_handoff: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const caller = yield* callerBotId();
      const groups = yield* groupService();
      if (caller !== null) {
        const item = yield* groups.itemFind(input.itemId).pipe(Effect.mapError(botFailure));
        if (item === null) {
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: "The bot group item was not found.",
          });
        }
        yield* assertGroupMembership(item.groupId, "bot_group_item_handoff", "items", true);
      } else {
        yield* assertBotTool({}, "bot_group_item_handoff", "items", true);
      }
      const invocation = yield* readCaller();
      return yield* groups
        .itemHandoff(input, { modeCeiling: invocation.limits })
        .pipe(Effect.mapError(botFailure));
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof BotsToolkit.tools>;

export const layer = McpToolAccess.toLayer(BotsToolkit, handlers);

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
import { assertFullAccess, readCaller } from "../../threadAccess.ts";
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
      yield* assertBotTool({ botId: input.botId }, "bot_get", "threads", false);
      const bots = yield* BotService.BotService;
      return yield* bots.get(input.botId).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_send: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      yield* assertBotTool({ botId: input.botId }, "bot_send", "messaging", true);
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
      yield* assertBotTool({ botId: input.botId }, "bot_switch_agent", "messaging", true);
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
      const { callerBotId: caller, botId } = yield* scopedBotFilter(input.botId);
      yield* assertBotTool(botId === undefined ? {} : { botId }, "bot_run_list", "threads", false);
      const bots = yield* BotService.BotService;
      return yield* bots
        .listRuns(
          input.botId === undefined && caller !== null ? { ...input, botId: caller } : input,
        )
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
      const bots = yield* BotService.BotService;
      const item = yield* bots.findItem(input.itemId).pipe(Effect.mapError(botFailure));
      yield* assertBotTool(
        item === null ? {} : { botId: item.botId },
        "bot_item_handoff",
        "items",
        true,
      );
      const caller = yield* readCaller();
      return yield* bots
        .handoffItem(input, { modeCeiling: caller.limits })
        .pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_mention: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      yield* assertBotTool({ botId: input.targetBotId }, "bot_mention", "messaging", true);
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
  bot_look_around_get: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      yield* assertBotTool({ botId: input.botId }, "bot_look_around_get", "look_around", false);
      const bots = yield* BotService.BotService;
      return yield* bots.getLookAround(input).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_look_around_set: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      yield* assertBotTool({ botId: input.botId }, "bot_look_around_set", "look_around", true);
      const bots = yield* BotService.BotService;
      return yield* bots.setLookAround(input).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_look_around_run: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      yield* assertBotTool({ botId: input.botId }, "bot_look_around_run", "look_around", true);
      const bots = yield* BotService.BotService;
      return yield* bots.runLookAround(input).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_suggestion_list: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const { callerBotId: caller, botId } = yield* scopedBotFilter(input.botId);
      yield* assertBotTool(
        botId === undefined ? {} : { botId },
        "bot_suggestion_list",
        "suggestions",
        false,
      );
      const bots = yield* BotService.BotService;
      return yield* bots
        .listSuggestions(
          input.botId === undefined && caller !== null ? { ...input, botId: caller } : input,
        )
        .pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_suggestion_create: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      yield* assertBotTool({ botId: input.botId }, "bot_suggestion_create", "suggestions", true);
      const bots = yield* BotService.BotService;
      return yield* bots
        .createSuggestion({ ...input, source: input.source ?? "model" })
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
      yield* assertUpkeepBotOwner(input.botId);
      yield* assertBotTool({ botId: input.botId }, "bot_upkeep_get", "memory_upkeep", false);
      const bots = yield* BotService.BotService;
      return yield* bots.getUpkeep(input).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_upkeep_set: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      yield* assertUpkeepBotOwner(input.botId);
      yield* assertBotTool({ botId: input.botId }, "bot_upkeep_set", "memory_upkeep", true);
      const bots = yield* BotService.BotService;
      return yield* bots.setUpkeep(input).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_upkeep_run: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      yield* assertUpkeepBotOwner(input.botId);
      yield* assertBotTool({ botId: input.botId }, "bot_upkeep_run", "memory_upkeep", true);
      const bots = yield* BotService.BotService;
      return yield* bots.runUpkeep(input).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_upkeep_apply: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      yield* assertUpkeepBotOwner(input.botId);
      yield* assertBotTool({ botId: input.botId }, "bot_upkeep_apply", "memory_upkeep", true);
      const bots = yield* BotService.BotService;
      return yield* bots.applyUpkeepProposal(input).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_upkeep_undo: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      yield* assertUpkeepBotOwner(input.botId);
      yield* assertBotTool({ botId: input.botId }, "bot_upkeep_undo", "memory_upkeep", true);
      const bots = yield* BotService.BotService;
      return yield* bots.undoUpkeep(input).pipe(Effect.mapError(botFailure));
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
  bot_import_inspect: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      yield* assertHumanCaller("Inspecting a local bot folder");
      const caller = yield* readCaller();
      yield* assertFullAccess(
        caller,
        "Inspecting a local bot folder needs a full-access MCP client.",
      );
      yield* assertBotTool({}, "bot_import_inspect", "templates", false);
      const bots = yield* BotService.BotService;
      return yield* bots.inspectImport(input).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_import_apply: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      yield* assertHumanCaller("Applying a bot folder import");
      const caller = yield* readCaller();
      yield* assertFullAccess(
        caller,
        "Applying a local bot folder import needs a full-access MCP client.",
      );
      yield* assertBotTool({ botId: input.botId }, "bot_import_apply", "templates", true);
      const bots = yield* BotService.BotService;
      return yield* bots.applyImport(input).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_skill_list: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      yield* assertBotTool({ botId: input.botId }, "bot_skill_list", "skills", false);
      const bots = yield* BotService.BotService;
      return yield* bots.listSkills(input).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_skill_read: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      yield* assertBotTool({ botId: input.botId }, "bot_skill_read", "skills", false);
      const bots = yield* BotService.BotService;
      return yield* bots.readSkill(input).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_skill_write: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      yield* assertBotTool({ botId: input.botId }, "bot_skill_write", "skills", true);
      const bots = yield* BotService.BotService;
      return yield* bots.writeSkill(input).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_skill_delete: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      yield* assertBotTool({ botId: input.botId }, "bot_skill_delete", "skills", true);
      const bots = yield* BotService.BotService;
      return yield* bots.deleteSkill(input).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_tool_policy_get: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      yield* assertBotTool({ botId: input.botId }, "bot_tool_policy_get", "tool_policy", false);
      const bots = yield* BotService.BotService;
      return yield* bots.getToolPolicy(input).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_tool_policy_set: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      yield* assertHumanCaller("Changing a bot tool policy");
      yield* assertBotTool({ botId: input.botId }, "bot_tool_policy_set", "tool_policy", true);
      const bots = yield* BotService.BotService;
      return yield* bots.setToolPolicy(input).pipe(Effect.mapError(botFailure));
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
      yield* assertHumanCaller("Creating a bot group");
      yield* assertBotTool({}, "bot_group_create", "messaging", true);
      const groups = yield* groupService();
      return yield* groups
        .upsert({ ...input, createdBy: "agent", creationSource: "mcp" })
        .pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_group_update: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      yield* assertHumanCaller("Updating a bot group");
      yield* assertBotTool({}, "bot_group_update", "messaging", true);
      const groups = yield* groupService();
      return yield* groups
        .upsert({ ...input, createdBy: "agent", creationSource: "mcp" })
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
      yield* assertHumanCaller("Adding a bot group member");
      yield* assertBotTool({}, "bot_group_member_add", "messaging", true);
      const groups = yield* groupService();
      return yield* groups.addMember(input).pipe(Effect.mapError(botFailure));
    }),
  ),
  bot_group_member_remove: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      yield* assertHumanCaller("Removing a bot group member");
      yield* assertBotTool({}, "bot_group_member_remove", "messaging", true);
      const groups = yield* groupService();
      return yield* groups.removeMember(input).pipe(Effect.mapError(botFailure));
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
      yield* assertHumanCaller("Sending a bot group room message");
      yield* assertBotTool({}, "bot_group_message_send", "messaging", true);
      const caller = yield* readCaller();
      const groups = yield* groupService();
      return yield* groups
        .sendMessage(input, { modeCeiling: caller.limits })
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
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const caller = yield* McpInvocationContext.requireThreadScope(scope, "bot_group_mention");
      yield* assertBotTool(
        { threadId: caller.thread.threadId },
        "bot_group_mention",
        "messaging",
        true,
      );
      const invocation = yield* readCaller();
      const groups = yield* groupService();
      return yield* groups
        .mentionFromBot(
          {
            ...input,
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

import {
  BotAgentSwitchInput,
  BotAgentSwitchResult,
  BotGetInput,
  BotGetResult,
  BotGroupCreateInput,
  BotGroupDeleteInput,
  BotGroupDeleteResult,
  BotGroupGetInput,
  BotGroupGetResult,
  BotGroupItemDeleteInput,
  BotGroupItemDeleteResult,
  BotGroupItemHandoffInput,
  BotGroupItemHandoffResult,
  BotGroupItemListInput,
  BotGroupItemListResult,
  BotGroupItemUpsertInput,
  BotGroupItemUpsertResult,
  BotGroupListResult,
  BotGroupMemberAddInput,
  BotGroupMemberMutationResult,
  BotGroupMemberRemoveInput,
  BotGroupMessageListInput,
  BotGroupMessageListResult,
  BotGroupMessageSendInput,
  BotGroupMessageSendResult,
  BotGroupMentionInput,
  BotGroupMentionResult,
  BotGroupMutationResult,
  BotGroupRoomDeleteInput,
  BotGroupRoomDeleteResult,
  BotGroupRoomListInput,
  BotGroupRoomListResult,
  BotGroupRoomMutationResult,
  BotGroupRoomUpsertInput,
  BotGroupUpdateInput,
  BotImportApplyInput,
  BotImportApplyResult,
  BotImportInspectInput,
  BotImportPlan,
  BotItemHandoffInput,
  BotItemHandoffResult,
  BotItemListInput,
  BotItemListResult,
  BotItemUpsertInput,
  BotItemUpsertResult,
  BotListResult,
  BotLookAroundGetInput,
  BotLookAroundRunInput,
  BotLookAroundRunResult,
  BotLookAroundSetInput,
  BotLookAroundView,
  BotMemoryAppendInput,
  BotMemoryAppendResult,
  BotMentionInput,
  BotMentionResult,
  BotRunListInput,
  BotRunListResult,
  BotSendInput,
  BotSendResult,
  BotSkillDeleteInput,
  BotSkillDeleteResult,
  BotSkillListInput,
  BotSkillListResult,
  BotSkillReadInput,
  BotSkillReadResult,
  BotSkillWriteInput,
  BotSkillWriteResult,
  BotSuggestionConvertInput,
  BotSuggestionConvertResult,
  BotSuggestionCreateInput,
  BotSuggestionCreateResult,
  BotSuggestionDismissInput,
  BotSuggestionDismissResult,
  BotSuggestionListInput,
  BotSuggestionListResult,
  BotSuggestionUpdateInput,
  BotSuggestionUpdateResult,
  BotTemplateCreateInput,
  BotTemplateCreateResult,
  BotTemplateListInput,
  BotTemplateListResult,
  BotTemplatePreviewInput,
  BotTemplatePreviewResult,
  BotToolPolicyGetInput,
  BotToolPolicyResult,
  BotToolPolicySetInput,
  BotUpkeepApplyInput,
  BotUpkeepGetInput,
  BotUpkeepRunInput,
  BotUpkeepRunResult,
  BotUpkeepSetInput,
  BotUpkeepUndoInput,
  BotUpkeepUndoResult,
  BotUpkeepView,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as BotService from "../../../bots/BotService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const dependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService.ThreadManagementService,
  BotService.BotService,
];

const BotListTool = Tool.make("bot_list", {
  description: "List local bots and the threads associated with them.",
  // No `parameters`: Tool.make defaults to Tool.EmptyParams, which serializes to a
  // top-level object schema. An explicit empty Struct yields `{"not":{"type":"null"}}`,
  // which MCP clients reject.
  success: BotListResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "List local bots")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const BotGetTool = Tool.make("bot_get", {
  description:
    "Read one local bot by `botId`: configuration, soul and memory files, and associated threads.",
  parameters: BotGetInput,
  success: BotGetResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Get a local bot")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const BotSendTool = Tool.make("bot_send", {
  description:
    "Send a message to a local bot's home chat. Creates the home thread on first use. For a busy bot, `mode` defaults to the bot's follow-up policy: `queue` (the default) queues, while `steer` steers the running turn. An idle bot always starts. The bot's purpose, soul, and memory are injected as context. Runtime and interaction modes never exceed yours.",
  parameters: BotSendInput,
  success: BotSendResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Send to a local bot")
  .annotate(Tool.Destructive, true)
  .annotate(Tool.OpenWorld, true);

const BotSwitchAgentTool = Tool.make("bot_switch_agent", {
  description:
    "Switch a local bot's agent (model, runtime mode, interaction mode). Applies changed settings to the active Home Chat thread and updates the bot's defaults for new chats and automations. Runtime and interaction modes never exceed yours.",
  parameters: BotAgentSwitchInput,
  success: BotAgentSwitchResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Switch a bot agent")
  .annotate(Tool.Destructive, false);

const BotRunListTool = Tool.make("bot_run_list", {
  description:
    "List recent local bot runs, newest first. Pass `botId` to narrow to one bot, and `limit` (1-200, default 100).",
  parameters: BotRunListInput,
  success: BotRunListResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "List bot runs")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const BotMemoryAppendTool = Tool.make("bot_memory_append", {
  description:
    "Append a durable note to the calling thread's bot memory. Use for facts, decisions, or preferences worth recalling in later turns. Append-only; only works in a thread associated with a bot.",
  parameters: BotMemoryAppendInput,
  success: BotMemoryAppendResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Append bot memory")
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const BotItemListTool = Tool.make("bot_item_list", {
  description:
    "List local bot home items (tasks, questions, handoffs) and their handoff history. Pass `botId` to narrow to one bot.",
  parameters: BotItemListInput,
  success: BotItemListResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "List bot items")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const BotItemUpsertTool = Tool.make("bot_item_upsert", {
  description:
    "Create or update a local bot home item. Waiting items (`waiting`, `needs_you`) require `waitingReason`; `suggestedReplies` (up to 5) are only allowed while waiting. Reuse `id` to update, or `clientRequestId` to make retries idempotent.",
  parameters: BotItemUpsertInput,
  success: BotItemUpsertResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Upsert a bot item")
  .annotate(Tool.Destructive, false);

const BotItemHandoffTool = Tool.make("bot_item_handoff", {
  description:
    "Hand an open local bot home item between the bot and the user. Handing to `user` marks the item `needs_you`; handing back to `bot` resumes a waiting item as `in_progress`. Terminal items (done/closed) cannot be handed off. Reuse `clientRequestId` to make retries idempotent.",
  parameters: BotItemHandoffInput,
  success: BotItemHandoffResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Hand off a bot item")
  .annotate(Tool.Destructive, false);

const BotMentionTool = Tool.make("bot_mention", {
  description:
    "Mention a local bot from a thread: start a new worker thread in the bot's home project with the bot's purpose, soul, and memory plus your message. Does not reuse the bot's home chat.",
  parameters: BotMentionInput,
  success: BotMentionResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Mention a local bot")
  .annotate(Tool.Destructive, true)
  .annotate(Tool.OpenWorld, true);

const BotLookAroundGetTool = Tool.make("bot_look_around_get", {
  description:
    "Read a bot's look-around schedule, last run status, and read-only guarantee. Look-around only reads local bot and thread metadata and never starts provider tools.",
  parameters: BotLookAroundGetInput,
  success: BotLookAroundView,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Get bot look-around")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const BotLookAroundSetTool = Tool.make("bot_look_around_set", {
  description:
    "Enable, disable, or change a bot's look-around cadence. Defaults to weekdays 08:00-20:00 every 4 hours.",
  parameters: BotLookAroundSetInput,
  success: BotLookAroundView,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Set bot look-around")
  .annotate(Tool.Destructive, false);

const BotLookAroundRunTool = Tool.make("bot_look_around_run", {
  description:
    "Run look-around now for a bot: reads local items, runs, and recent threads and creates structured suggestions. Skips when the bot is busy or the schedule is disabled. Missed scheduled runs catch up at most once.",
  parameters: BotLookAroundRunInput,
  success: BotLookAroundRunResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Run bot look-around")
  .annotate(Tool.Destructive, false);

const BotSuggestionListTool = Tool.make("bot_suggestion_list", {
  description:
    "List bot suggestions (title, summary, evidence, suggested action, status) newest first. Filter by botId and status.",
  parameters: BotSuggestionListInput,
  success: BotSuggestionListResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "List bot suggestions")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const BotSuggestionCreateTool = Tool.make("bot_suggestion_create", {
  description:
    "Create or refresh a structured suggestion on a bot home. Active suggestions with the same title update in place. Include evidence links and a concrete suggested action.",
  parameters: BotSuggestionCreateInput,
  success: BotSuggestionCreateResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Create a bot suggestion")
  .annotate(Tool.Destructive, false);

const BotSuggestionUpdateTool = Tool.make("bot_suggestion_update", {
  description: "Edit an active bot suggestion's title, summary, evidence, or action.",
  parameters: BotSuggestionUpdateInput,
  success: BotSuggestionUpdateResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Update a bot suggestion")
  .annotate(Tool.Destructive, false);

const BotSuggestionDismissTool = Tool.make("bot_suggestion_dismiss", {
  description: "Dismiss a new bot suggestion. Converted suggestions cannot be dismissed.",
  parameters: BotSuggestionDismissInput,
  success: BotSuggestionDismissResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Dismiss a bot suggestion")
  .annotate(Tool.Destructive, false);

const BotSuggestionConvertTool = Tool.make("bot_suggestion_convert", {
  description:
    "Convert a bot suggestion into an open home item or a new thread in the bot's home project. Reuse clientRequestId to make retries idempotent.",
  parameters: BotSuggestionConvertInput,
  success: BotSuggestionConvertResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Convert a bot suggestion")
  .annotate(Tool.Destructive, true)
  .annotate(Tool.OpenWorld, true);

const BotUpkeepGetTool = Tool.make("bot_upkeep_get", {
  description:
    "Read a bot's memory upkeep schedule and last result. Upkeep only rewrites memory.md and never touches soul.md.",
  parameters: BotUpkeepGetInput,
  success: BotUpkeepView,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Get bot memory upkeep")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const BotUpkeepSetTool = Tool.make("bot_upkeep_set", {
  description: "Enable, disable, or schedule a bot's memory upkeep (off, daily, or weekly).",
  parameters: BotUpkeepSetInput,
  success: BotUpkeepView,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Set bot memory upkeep")
  .annotate(Tool.Destructive, false);

const BotUpkeepRunTool = Tool.make("bot_upkeep_run", {
  description:
    "Trigger a bot memory upkeep run. Without content it checks for new conversations and reports what is missing. With content it validates and applies that proposal atomically, creating a memory revision. Skips while busy or disabled.",
  parameters: BotUpkeepRunInput,
  success: BotUpkeepRunResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Run bot memory upkeep")
  .annotate(Tool.Destructive, true);

const BotUpkeepApplyTool = Tool.make("bot_upkeep_apply", {
  description:
    "Validate and atomically apply a proposed memory.md rewrite for a bot, creating a new revision. Large or empty proposals are rejected; soul.md is never modified. Skips while the bot is busy or upkeep is disabled.",
  parameters: BotUpkeepApplyInput,
  success: BotUpkeepRunResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Apply a bot memory proposal")
  .annotate(Tool.Destructive, true);

const BotUpkeepUndoTool = Tool.make("bot_upkeep_undo", {
  description:
    "Restore a bot's previous memory.md revision as a new revision. Fails when there is no earlier revision or expectedRevision does not match.",
  parameters: BotUpkeepUndoInput,
  success: BotUpkeepUndoResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Undo bot memory upkeep")
  .annotate(Tool.Destructive, true);

const BotTemplateListTool = Tool.make("bot_template_list", {
  description: "List built-in versioned bot templates.",
  parameters: BotTemplateListInput,
  success: BotTemplateListResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "List bot templates")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const BotTemplatePreviewTool = Tool.make("bot_template_preview", {
  description:
    "Preview the files and paused schedules a bot template will create, before a home project is chosen.",
  parameters: BotTemplatePreviewInput,
  success: BotTemplatePreviewResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Preview a bot template")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const BotTemplateCreateTool = Tool.make("bot_template_create", {
  description:
    "Create a bot from a built-in template. Requires a chosen homeProjectId; template schedules are created paused. Template updates never change existing bots.",
  parameters: BotTemplateCreateInput,
  success: BotTemplateCreateResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Create a bot from a template")
  .annotate(Tool.Destructive, false);

const BotImportInspectTool = Tool.make("bot_import_inspect", {
  description:
    "Inspect a local bot folder (Orca, OpenClaw, Hermes-like layouts) and return a diff plan for soul, memory, skills, and paused schedules. Skips credentials, logins, tokens, secrets, and symlinks. Available to user sessions only. Nothing is written.",
  parameters: BotImportInspectInput,
  success: BotImportPlan,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Inspect a bot folder for import")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const BotImportApplyTool = Tool.make("bot_import_apply", {
  description:
    "Apply an inspected bot folder import to a bot after explicit confirmation. Copies files rather than symlinks, creates paused schedules, and records untrusted provenance. Requires the previewed expectedPlanHash and fails when it is missing or no longer matches. Available to user sessions only.",
  parameters: BotImportApplyInput,
  success: BotImportApplyResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Apply a bot folder import")
  .annotate(Tool.Destructive, true);

const BotSkillListTool = Tool.make("bot_skill_list", {
  description:
    "List a bot's skills from its skills/ directory with the manifest revision and hash.",
  parameters: BotSkillListInput,
  success: BotSkillListResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "List bot skills")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const BotSkillReadTool = Tool.make("bot_skill_read", {
  description: "Read one bot skill's SKILL.md content and content hash.",
  parameters: BotSkillReadInput,
  success: BotSkillReadResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Read a bot skill")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const BotSkillWriteTool = Tool.make("bot_skill_write", {
  description:
    "Write a bot skill as skills/<name>/SKILL.md using the T3 skill frontmatter format. Skill names are path-safe slugs and content has a size cap.",
  parameters: BotSkillWriteInput,
  success: BotSkillWriteResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Write a bot skill")
  .annotate(Tool.Destructive, false);

const BotSkillDeleteTool = Tool.make("bot_skill_delete", {
  description: "Delete one bot skill and record a new skills manifest revision.",
  parameters: BotSkillDeleteInput,
  success: BotSkillDeleteResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Delete a bot skill")
  .annotate(Tool.Destructive, true);

const BotToolPolicyGetTool = Tool.make("bot_tool_policy_get", {
  description:
    "Read a bot's tool policy and the effective enforcement. Enforced: bot MCP toolkit checks and built-in read-only pipelines. Sandbox-dependent: provider shell/file tools and external MCP servers.",
  parameters: BotToolPolicyGetInput,
  success: BotToolPolicyResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Get bot tool policy")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const BotToolPolicySetTool = Tool.make("bot_tool_policy_set", {
  description:
    "Set a bot's tool policy: inherit or override defaults, readOnly, allowed tool names, allowed MCP servers, and allowed or denied capabilities. Available to user sessions only, so bots cannot weaken their own policy. Provider-native tools remain sandbox-dependent.",
  parameters: BotToolPolicySetInput,
  success: BotToolPolicyResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Set bot tool policy")
  .annotate(Tool.Destructive, false);

const BotGroupListTool = Tool.make("bot_group_list", {
  description: "List local bot groups with their project, members, and settings.",
  // Empty parameter schemas must stay implicit; see BotListTool.
  success: BotGroupListResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "List bot groups")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const BotGroupGetTool = Tool.make("bot_group_get", {
  description: "Read one bot group with its members and rooms.",
  parameters: BotGroupGetInput,
  success: BotGroupGetResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Get a bot group")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const BotGroupCreateTool = Tool.make("bot_group_create", {
  description:
    "Create a local bot group. Member bot names must be unique (case-insensitive, trimmed) and every bot and project must exist.",
  parameters: BotGroupCreateInput,
  success: BotGroupMutationResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Create a bot group")
  .annotate(Tool.Destructive, false);

const BotGroupUpdateTool = Tool.make("bot_group_update", {
  description:
    "Update a bot group's name, home project, settings, or member list. Removing a member cancels its unfinished group runs, returns its open items to the user, and disables its group automations.",
  parameters: BotGroupUpdateInput,
  success: BotGroupMutationResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Update a bot group")
  .annotate(Tool.Destructive, true);

const BotGroupDeleteTool = Tool.make("bot_group_delete", {
  description: "Delete a bot group, its rooms, messages, items, and group-scoped automations.",
  parameters: BotGroupDeleteInput,
  success: BotGroupDeleteResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Delete a bot group")
  .annotate(Tool.Destructive, true);

const BotGroupMemberAddTool = Tool.make("bot_group_member_add", {
  description: "Add a local bot to a bot group. Member names must be unique in the group.",
  parameters: BotGroupMemberAddInput,
  success: BotGroupMemberMutationResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Add a bot group member")
  .annotate(Tool.Destructive, false);

const BotGroupMemberRemoveTool = Tool.make("bot_group_member_remove", {
  description:
    "Remove a bot from a bot group. Cancels unfinished group runs, moves open items back to the user, and disables group automations run by that bot.",
  parameters: BotGroupMemberRemoveInput,
  success: BotGroupMemberMutationResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Remove a bot group member")
  .annotate(Tool.Destructive, true);

const BotGroupRoomListTool = Tool.make("bot_group_room_list", {
  description:
    "List bot group rooms with member execution states, items, handoffs, and group automations.",
  parameters: BotGroupRoomListInput,
  success: BotGroupRoomListResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "List bot group rooms")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const BotGroupRoomCreateTool = Tool.make("bot_group_room_create", {
  description:
    "Create or update a shared room in a bot group. Room settings can override the busy follow-up policy.",
  parameters: BotGroupRoomUpsertInput,
  success: BotGroupRoomMutationResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Create a bot group room")
  .annotate(Tool.Destructive, false);

const BotGroupRoomDeleteTool = Tool.make("bot_group_room_delete", {
  description: "Delete a bot group room, its messages, and its room-scoped automations.",
  parameters: BotGroupRoomDeleteInput,
  success: BotGroupRoomDeleteResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Delete a bot group room")
  .annotate(Tool.Destructive, true);

const BotGroupMessageSendTool = Tool.make("bot_group_message_send", {
  description:
    "Send a message to a bot group room. Mention members with @name or mentionBotIds to trigger them; when the group is not mention-only, an unaddressed message fans out to members up to the cap.",
  parameters: BotGroupMessageSendInput,
  success: BotGroupMessageSendResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Send a bot group room message")
  .annotate(Tool.Destructive, true)
  .annotate(Tool.OpenWorld, true);

const BotGroupMessagesTool = Tool.make("bot_group_messages", {
  description: "List recent messages in a bot group room, oldest first.",
  parameters: BotGroupMessageListInput,
  success: BotGroupMessageListResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "List bot group messages")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const BotGroupMentionTool = Tool.make("bot_group_mention", {
  description:
    "Mention another member of the calling bot's room. Only usable by a bot in a group room context. The server enforces membership, depth and turn budgets, loop detection, and an explicit target list.",
  parameters: BotGroupMentionInput,
  success: BotGroupMentionResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Mention a bot group member")
  .annotate(Tool.Destructive, true)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const BotGroupItemListTool = Tool.make("bot_group_item_list", {
  description:
    "List shared bot group items and their handoff history. Filter by groupId or roomId.",
  parameters: BotGroupItemListInput,
  success: BotGroupItemListResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "List bot group items")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const BotGroupItemUpsertTool = Tool.make("bot_group_item_upsert", {
  description:
    "Create or update a shared bot group item. Waiting statuses need a waiting reason; suggested replies only apply while waiting. A bot assignee must be a current group member.",
  parameters: BotGroupItemUpsertInput,
  success: BotGroupItemUpsertResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Upsert a bot group item")
  .annotate(Tool.Destructive, false);

const BotGroupItemDeleteTool = Tool.make("bot_group_item_delete", {
  description: "Delete a shared bot group item and its handoff history.",
  parameters: BotGroupItemDeleteInput,
  success: BotGroupItemDeleteResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Delete a bot group item")
  .annotate(Tool.Destructive, true);

const BotGroupItemHandoffTool = Tool.make("bot_group_item_handoff", {
  description:
    "Hand a shared bot group item between the user and current group members or between members. Terminal items cannot be handed off; reuse clientRequestId to retry idempotently.",
  parameters: BotGroupItemHandoffInput,
  success: BotGroupItemHandoffResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Hand off a bot group item")
  .annotate(Tool.Destructive, false);

export const BotsToolkit = Toolkit.make(
  BotListTool,
  BotGetTool,
  BotSendTool,
  BotSwitchAgentTool,
  BotRunListTool,
  BotMemoryAppendTool,
  BotItemListTool,
  BotItemUpsertTool,
  BotItemHandoffTool,
  BotMentionTool,
  BotLookAroundGetTool,
  BotLookAroundSetTool,
  BotLookAroundRunTool,
  BotSuggestionListTool,
  BotSuggestionCreateTool,
  BotSuggestionUpdateTool,
  BotSuggestionDismissTool,
  BotSuggestionConvertTool,
  BotUpkeepGetTool,
  BotUpkeepSetTool,
  BotUpkeepRunTool,
  BotUpkeepApplyTool,
  BotUpkeepUndoTool,
  BotTemplateListTool,
  BotTemplatePreviewTool,
  BotTemplateCreateTool,
  BotImportInspectTool,
  BotImportApplyTool,
  BotSkillListTool,
  BotSkillReadTool,
  BotSkillWriteTool,
  BotSkillDeleteTool,
  BotToolPolicyGetTool,
  BotToolPolicySetTool,
  BotGroupListTool,
  BotGroupGetTool,
  BotGroupCreateTool,
  BotGroupUpdateTool,
  BotGroupDeleteTool,
  BotGroupMemberAddTool,
  BotGroupMemberRemoveTool,
  BotGroupRoomListTool,
  BotGroupRoomCreateTool,
  BotGroupRoomDeleteTool,
  BotGroupMessageSendTool,
  BotGroupMessagesTool,
  BotGroupMentionTool,
  BotGroupItemListTool,
  BotGroupItemUpsertTool,
  BotGroupItemDeleteTool,
  BotGroupItemHandoffTool,
);

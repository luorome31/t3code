import {
  BotAgentSwitchInput,
  BotAgentSwitchResult,
  BotGetInput,
  BotGetResult,
  BotItemHandoffInput,
  BotItemHandoffResult,
  BotItemListInput,
  BotItemListResult,
  BotItemUpsertInput,
  BotItemUpsertResult,
  BotListResult,
  BotMemoryAppendInput,
  BotMemoryAppendResult,
  BotMentionInput,
  BotMentionResult,
  BotRunListInput,
  BotRunListResult,
  BotSendInput,
  BotSendResult,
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
);

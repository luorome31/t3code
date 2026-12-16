import {
  BotGetInput,
  BotGetResult,
  BotListResult,
  BotMemoryAppendInput,
  BotMemoryAppendResult,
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
    "Send a message to a local bot's home chat. Creates the home thread on first use. `mode` defaults to `auto`: starts an idle bot, steers a running turn, or queues. The bot's purpose, soul, and memory are injected as context. Runtime and interaction modes never exceed yours.",
  parameters: BotSendInput,
  success: BotSendResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Send to a local bot")
  .annotate(Tool.Destructive, true)
  .annotate(Tool.OpenWorld, true);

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

export const BotsToolkit = Toolkit.make(BotListTool, BotGetTool, BotSendTool, BotMemoryAppendTool);

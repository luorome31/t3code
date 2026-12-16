import {
  BotAgentSwitchResult,
  BotGetResult,
  BotId,
  BotListResult,
  BotRunListResult,
  BotSendResult,
} from "@t3tools/contracts";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Argument, Command, Flag } from "effect/cli";

import { projectLocationFlags } from "./config.ts";
import {
  jsonFlag,
  printJson,
  readMessageArgument,
  reportThreadErrors,
  ThreadUsageError,
  withThreadTools,
} from "./thread.ts";

const decodeBotIdValue = Schema.decodeUnknownEffect(BotId);
const decodeBotId = (value: string) =>
  decodeBotIdValue(value.trim()).pipe(
    Effect.mapError(() => new ThreadUsageError({ detail: `'${value}' is not a bot id.` })),
  );

const botArgument = Argument.String("bot").pipe(Argument.withDescription("Bot id."));
const messageArgument = Argument.String("message").pipe(
  Argument.withDescription("Message for the bot's home chat, or - to read it from stdin."),
);

const botListCommand = Command.make("list", {
  ...projectLocationFlags,
  json: jsonFlag,
}).pipe(
  Command.withDescription("List local bots and their associated threads."),
  Command.withHandler((flags) =>
    withThreadTools(
      flags,
      Effect.fn("cli.bot.list")(function* (tools) {
        const result = yield* tools.call("bot_list", {}, BotListResult);
        if (flags.json) return yield* printJson(result);
        for (const bot of result.bots) {
          const home = bot.homeThreadId === null ? "" : `  home ${bot.homeThreadId}`;
          yield* Console.log(`${bot.id}  ${bot.name}${home}`);
        }
      }),
    ).pipe(reportThreadErrors),
  ),
);

const botShowCommand = Command.make("show", {
  ...projectLocationFlags,
  bot: botArgument,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Show a bot's configuration, home files, and threads."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const botId = yield* decodeBotId(flags.bot);
      yield* withThreadTools(
        flags,
        Effect.fn("cli.bot.show")(function* (tools) {
          const result = yield* tools.call("bot_get", { botId }, BotGetResult);
          if (flags.json) return yield* printJson(result);
          const { bot, soul, memory, threads } = result;
          yield* Console.log(`${bot.id}  ${bot.name}`);
          yield* Console.log(`Project: ${bot.homeProjectId}`);
          yield* Console.log(
            `Runtime: ${bot.modelSelection.instanceId}/${bot.modelSelection.model}  ${bot.runtimeMode}/${bot.interactionMode}`,
          );
          if (bot.purpose.length > 0) yield* Console.log(`Purpose: ${bot.purpose}`);
          if (threads.length > 0) {
            yield* Console.log("Threads:");
            for (const thread of threads) {
              yield* Console.log(`  ${thread.threadId}  ${thread.kind}`);
            }
          }
          yield* Console.log(`Soul (revision ${soul.revision}):`);
          if (soul.content.length > 0) yield* Console.log(soul.content);
          yield* Console.log(`Memory (revision ${memory.revision}):`);
          if (memory.content.length > 0) yield* Console.log(memory.content);
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const botSendCommand = Command.make("send", {
  ...projectLocationFlags,
  bot: botArgument,
  message: messageArgument,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Send a message to a bot's home chat."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const botId = yield* decodeBotId(flags.bot);
      const message = yield* readMessageArgument(flags.message);
      yield* withThreadTools(
        flags,
        Effect.fn("cli.bot.send")(function* (tools) {
          const sent = yield* tools.call("bot_send", { botId, text: message }, BotSendResult);
          if (flags.json) return yield* printJson(sent);
          yield* Console.log(
            `${sent.delivery === "started" ? "Started" : "Sent"} in ${sent.threadId} (${sent.status}).`,
          );
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const botSwitchCommand = Command.make("switch", {
  ...projectLocationFlags,
  bot: botArgument,
  instance: Flag.String("instance").pipe(Flag.withDescription("Provider instance id.")),
  model: Flag.String("model").pipe(Flag.withDescription("Model slug.")),
  runtime: Flag.String("runtime").pipe(Flag.withDescription("Runtime mode."), Flag.optional),
  interaction: Flag.String("interaction").pipe(
    Flag.withDescription("Interaction mode."),
    Flag.optional,
  ),
  json: jsonFlag,
}).pipe(
  Command.withDescription("Switch a bot's agent model and modes."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const botId = yield* decodeBotId(flags.bot);
      const runtimeMode = Option.getOrUndefined(flags.runtime);
      const interactionMode = Option.getOrUndefined(flags.interaction);
      yield* withThreadTools(
        flags,
        Effect.fn("cli.bot.switch")(function* (tools) {
          const result = yield* tools.call(
            "bot_switch_agent",
            {
              botId,
              modelSelection: { instanceId: flags.instance, model: flags.model },
              ...(runtimeMode === undefined ? {} : { runtimeMode }),
              ...(interactionMode === undefined ? {} : { interactionMode }),
            },
            BotAgentSwitchResult,
          );
          if (flags.json) return yield* printJson(result);
          const target = result.appliedToThread
            ? `Applied to ${result.threadId}`
            : "Defaults updated";
          yield* Console.log(
            `${target}: ${result.bot.modelSelection.instanceId}/${result.bot.modelSelection.model} ${result.bot.runtimeMode}/${result.bot.interactionMode}.`,
          );
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const botRunsCommand = Command.make("runs", {
  ...projectLocationFlags,
  bot: botArgument,
  json: jsonFlag,
}).pipe(
  Command.withDescription("List recent runs for a bot."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const botId = yield* decodeBotId(flags.bot);
      yield* withThreadTools(
        flags,
        Effect.fn("cli.bot.runs")(function* (tools) {
          const result = yield* tools.call("bot_run_list", { botId }, BotRunListResult);
          if (flags.json) return yield* printJson(result);
          for (const run of result.runs) {
            const thread = run.threadId === undefined ? "" : `  ${run.threadId}`;
            const detail = run.error === undefined ? "" : `  ${run.error}`;
            yield* Console.log(
              `${run.id}  ${run.sourceKind}  ${run.startedAt}  ${run.status}${thread}${detail}`,
            );
          }
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

export const botCommand = Command.make("bot").pipe(
  Command.withDescription("List, inspect, message, and switch local bots."),
  Command.withSubcommands([
    botListCommand,
    botShowCommand,
    botSendCommand,
    botSwitchCommand,
    botRunsCommand,
  ]),
);

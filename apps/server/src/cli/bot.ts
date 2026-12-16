import {
  BotAgentSwitchResult,
  BotGetResult,
  BotId,
  BotImportApplyResult,
  BotImportPlan,
  BotListResult,
  BotLookAroundRunResult,
  BotLookAroundView,
  BotRunListResult,
  BotSendResult,
  BotSkillDeleteResult,
  BotSkillListResult,
  BotSkillWriteResult,
  BotSuggestionConvertResult,
  BotSuggestionDismissResult,
  BotSuggestionListResult,
  BotTemplateCreateResult,
  BotTemplateListResult,
  BotTemplatePreviewResult,
  BotToolPolicyResult,
  BotUpkeepRunResult,
  BotUpkeepUndoResult,
  BotUpkeepView,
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
const suggestionArgument = Argument.String("suggestion").pipe(
  Argument.withDescription("Suggestion id."),
);
const templateArgument = Argument.String("template").pipe(Argument.withDescription("Template id."));
const pathArgument = Argument.String("path").pipe(
  Argument.withDescription("Local bot folder to inspect or import."),
);
const statusFlag = Flag.String("status").pipe(
  Flag.withDescription("Filter suggestions by status (new, dismissed, converted)."),
  Flag.optional,
);
const targetFlag = Flag.String("target").pipe(
  Flag.withDescription("Convert to an item or a new thread."),
  Flag.withDefault("item"),
);
const confirmFlag = Flag.Boolean("confirm").pipe(
  Flag.withDescription("Confirm writing imported files and paused schedules."),
  Flag.withDefault(false),
);
const planFlag = Flag.String("plan").pipe(
  Flag.withDescription("Required import plan hash from import-inspect."),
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

const botLookAroundCommand = Command.make("look-around", {
  ...projectLocationFlags,
  bot: botArgument,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Show a bot's look-around schedule and last status."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const botId = yield* decodeBotId(flags.bot);
      yield* withThreadTools(
        flags,
        Effect.fn("cli.bot.lookAround")(function* (tools) {
          const view = yield* tools.call("bot_look_around_get", { botId }, BotLookAroundView);
          if (flags.json) return yield* printJson(view);
          const cadence = view.config.cadence;
          yield* Console.log(
            `Look around: ${view.config.enabled ? "on" : "off"}  weekdays ${cadence.weekdays.join(",")} ${cadence.startHour}:00-${cadence.endHour}:00 every ${cadence.intervalHours}h`,
          );
          yield* Console.log(
            `Last run: ${view.status.lastStatus ?? "never"}${view.status.lastRunAt ? ` at ${view.status.lastRunAt}` : ""}${view.status.lastReason ? ` (${view.status.lastReason})` : ""}`,
          );
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const botLookAroundRunCommand = Command.make("look-around-run", {
  ...projectLocationFlags,
  bot: botArgument,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Run a bot's look-around now."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const botId = yield* decodeBotId(flags.bot);
      yield* withThreadTools(
        flags,
        Effect.fn("cli.bot.lookAroundRun")(function* (tools) {
          const result = yield* tools.call(
            "bot_look_around_run",
            { botId, trigger: "manual" },
            BotLookAroundRunResult,
          );
          if (flags.json) return yield* printJson(result);
          yield* Console.log(
            `Look around ${result.status}${result.reason ? ` (${result.reason})` : ""}: ${result.suggestionIds.length} suggestion(s).`,
          );
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const botSuggestionsCommand = Command.make("suggestions", {
  ...projectLocationFlags,
  bot: botArgument,
  status: statusFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("List a bot's suggestions."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const botId = yield* decodeBotId(flags.bot);
      const status = Option.getOrUndefined(flags.status);
      yield* withThreadTools(
        flags,
        Effect.fn("cli.bot.suggestions")(function* (tools) {
          const result = yield* tools.call(
            "bot_suggestion_list",
            { botId, ...(status === undefined ? {} : { status }) },
            BotSuggestionListResult,
          );
          if (flags.json) return yield* printJson(result);
          for (const suggestion of result.suggestions) {
            yield* Console.log(`${suggestion.id}  ${suggestion.status}  ${suggestion.title}`);
          }
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const botSuggestionDismissCommand = Command.make("suggestion-dismiss", {
  ...projectLocationFlags,
  suggestion: suggestionArgument,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Dismiss a bot suggestion."),
  Command.withHandler((flags) =>
    withThreadTools(
      flags,
      Effect.fn("cli.bot.suggestionDismiss")(function* (tools) {
        const result = yield* tools.call(
          "bot_suggestion_dismiss",
          { suggestionId: flags.suggestion },
          BotSuggestionDismissResult,
        );
        if (flags.json) return yield* printJson(result);
        yield* Console.log(`Dismissed ${result.suggestion.id}.`);
      }),
    ).pipe(reportThreadErrors),
  ),
);

const botSuggestionConvertCommand = Command.make("suggestion-convert", {
  ...projectLocationFlags,
  suggestion: suggestionArgument,
  target: targetFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Convert a bot suggestion into an item or a new thread."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      if (flags.target !== "item" && flags.target !== "thread") {
        return yield* new ThreadUsageError({ detail: "target must be item or thread." });
      }
      yield* withThreadTools(
        flags,
        Effect.fn("cli.bot.suggestionConvert")(function* (tools) {
          const result = yield* tools.call(
            "bot_suggestion_convert",
            { suggestionId: flags.suggestion, target: flags.target },
            BotSuggestionConvertResult,
          );
          if (flags.json) return yield* printJson(result);
          if (result.item !== undefined) {
            yield* Console.log(`Created item ${result.item.id}.`);
          } else if (result.threadId !== undefined) {
            yield* Console.log(`Started thread ${result.threadId}.`);
          }
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const botUpkeepCommand = Command.make("upkeep", {
  ...projectLocationFlags,
  bot: botArgument,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Show a bot's memory upkeep schedule and status."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const botId = yield* decodeBotId(flags.bot);
      yield* withThreadTools(
        flags,
        Effect.fn("cli.bot.upkeep")(function* (tools) {
          const view = yield* tools.call("bot_upkeep_get", { botId }, BotUpkeepView);
          if (flags.json) return yield* printJson(view);
          yield* Console.log(
            `Upkeep: ${view.config.enabled ? view.config.frequency : "off"} at ${view.config.hour}:00`,
          );
          yield* Console.log(
            `Last run: ${view.status.lastStatus ?? "never"}${view.status.lastRunAt ? ` at ${view.status.lastRunAt}` : ""}`,
          );
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const botUpkeepApplyCommand = Command.make("upkeep-apply", {
  ...projectLocationFlags,
  bot: botArgument,
  content: messageArgument,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Validate and apply a memory.md proposal to a bot."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const botId = yield* decodeBotId(flags.bot);
      const content = yield* readMessageArgument(flags.content);
      yield* withThreadTools(
        flags,
        Effect.fn("cli.bot.upkeepApply")(function* (tools) {
          const result = yield* tools.call(
            "bot_upkeep_apply",
            { botId, content, trigger: "manual" },
            BotUpkeepRunResult,
          );
          if (flags.json) return yield* printJson(result);
          yield* Console.log(
            `${result.status}${result.reason ? ` (${result.reason})` : ""}  revision ${result.memory?.revision ?? "unchanged"}`,
          );
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const botUpkeepUndoCommand = Command.make("upkeep-undo", {
  ...projectLocationFlags,
  bot: botArgument,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Restore the previous memory.md revision for a bot."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const botId = yield* decodeBotId(flags.bot);
      yield* withThreadTools(
        flags,
        Effect.fn("cli.bot.upkeepUndo")(function* (tools) {
          const result = yield* tools.call("bot_upkeep_undo", { botId }, BotUpkeepUndoResult);
          if (flags.json) return yield* printJson(result);
          yield* Console.log(
            `Restored revision ${result.restoredFromRevision} as revision ${result.memory.revision}.`,
          );
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const botTemplatesCommand = Command.make("templates", {
  ...projectLocationFlags,
  json: jsonFlag,
}).pipe(
  Command.withDescription("List built-in bot templates."),
  Command.withHandler((flags) =>
    withThreadTools(
      flags,
      Effect.fn("cli.bot.templates")(function* (tools) {
        const result = yield* tools.call("bot_template_list", {}, BotTemplateListResult);
        if (flags.json) return yield* printJson(result);
        for (const template of result.templates) {
          yield* Console.log(`${template.id}  v${template.version}  ${template.name}`);
        }
      }),
    ).pipe(reportThreadErrors),
  ),
);

const botTemplatePreviewCommand = Command.make("template-preview", {
  ...projectLocationFlags,
  template: templateArgument,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Preview files and paused tasks a template will create."),
  Command.withHandler((flags) =>
    withThreadTools(
      flags,
      Effect.fn("cli.bot.templatePreview")(function* (tools) {
        const result = yield* tools.call(
          "bot_template_preview",
          { templateId: flags.template },
          BotTemplatePreviewResult,
        );
        if (flags.json) return yield* printJson(result);
        yield* Console.log(`${result.name}: ${result.purpose}`);
        for (const file of result.files) {
          yield* Console.log(`  file  ${file.path} (${file.bytes} bytes)`);
        }
        for (const task of result.tasks) {
          yield* Console.log(`  task  ${task.title} (paused)`);
        }
      }),
    ).pipe(reportThreadErrors),
  ),
);

const botTemplateCreateCommand = Command.make("template-create", {
  ...projectLocationFlags,
  template: templateArgument,
  project: Flag.String("project").pipe(Flag.withDescription("Home project id.")),
  instance: Flag.String("instance").pipe(Flag.withDescription("Provider instance id.")),
  model: Flag.String("model").pipe(Flag.withDescription("Model slug.")),
  name: Flag.String("name").pipe(Flag.withDescription("Bot name."), Flag.optional),
  json: jsonFlag,
}).pipe(
  Command.withDescription("Create a bot from a template in a chosen home project."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const name = Option.getOrUndefined(flags.name);
      yield* withThreadTools(
        flags,
        Effect.fn("cli.bot.templateCreate")(function* (tools) {
          const result = yield* tools.call(
            "bot_template_create",
            {
              templateId: flags.template,
              homeProjectId: flags.project,
              modelSelection: { instanceId: flags.instance, model: flags.model },
              ...(name === undefined ? {} : { name }),
            },
            BotTemplateCreateResult,
          );
          if (flags.json) return yield* printJson(result);
          yield* Console.log(
            `Created ${result.bot.id} with ${result.createdTaskIds.length} paused task(s).`,
          );
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const botImportInspectCommand = Command.make("import-inspect", {
  ...projectLocationFlags,
  path: pathArgument,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Inspect a local bot folder and print an import plan."),
  Command.withHandler((flags) =>
    withThreadTools(
      flags,
      Effect.fn("cli.bot.importInspect")(function* (tools) {
        const plan = yield* tools.call("bot_import_inspect", { path: flags.path }, BotImportPlan);
        if (flags.json) return yield* printJson(plan);
        yield* Console.log(`Layout: ${plan.layout}  plan ${plan.planHash}`);
        for (const file of plan.files) {
          yield* Console.log(`  ${file.kind}  ${file.sourcePath} -> ${file.targetPath}`);
        }
        for (const task of plan.tasks) {
          yield* Console.log(`  task  ${task.title} (paused)`);
        }
        for (const skipped of plan.skipped) {
          yield* Console.log(`  skipped  ${skipped.sourcePath}: ${skipped.reason}`);
        }
      }),
    ).pipe(reportThreadErrors),
  ),
);

const botImportApplyCommand = Command.make("import-apply", {
  ...projectLocationFlags,
  bot: botArgument,
  path: pathArgument,
  plan: planFlag,
  confirm: confirmFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Apply an inspected bot folder import after confirmation."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const botId = yield* decodeBotId(flags.bot);
      yield* withThreadTools(
        flags,
        Effect.fn("cli.bot.importApply")(function* (tools) {
          const result = yield* tools.call(
            "bot_import_apply",
            {
              botId,
              path: flags.path,
              confirmed: flags.confirm,
              expectedPlanHash: flags.plan,
            },
            BotImportApplyResult,
          );
          if (flags.json) return yield* printJson(result);
          yield* Console.log(
            `Imported ${result.appliedFiles.length} file(s) and ${result.createdTaskIds.length} paused task(s).`,
          );
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const botSkillsCommand = Command.make("skills", {
  ...projectLocationFlags,
  bot: botArgument,
  json: jsonFlag,
}).pipe(
  Command.withDescription("List a bot's skills."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const botId = yield* decodeBotId(flags.bot);
      yield* withThreadTools(
        flags,
        Effect.fn("cli.bot.skills")(function* (tools) {
          const result = yield* tools.call("bot_skill_list", { botId }, BotSkillListResult);
          if (flags.json) return yield* printJson(result);
          yield* Console.log(`Skills revision ${result.revision}:`);
          for (const skill of result.skills) {
            yield* Console.log(`  ${skill.name}  ${skill.path}  ${skill.bytes} bytes`);
          }
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const botSkillWriteCommand = Command.make("skill-write", {
  ...projectLocationFlags,
  bot: botArgument,
  name: Flag.String("name").pipe(Flag.withDescription("Skill name.")),
  content: messageArgument,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Write a bot skill as skills/<name>/SKILL.md."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const botId = yield* decodeBotId(flags.bot);
      const content = yield* readMessageArgument(flags.content);
      yield* withThreadTools(
        flags,
        Effect.fn("cli.bot.skillWrite")(function* (tools) {
          const result = yield* tools.call(
            "bot_skill_write",
            { botId, name: flags.name, content },
            BotSkillWriteResult,
          );
          if (flags.json) return yield* printJson(result);
          yield* Console.log(`Wrote ${result.skill.path} (skills revision ${result.revision}).`);
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const botSkillDeleteCommand = Command.make("skill-delete", {
  ...projectLocationFlags,
  bot: botArgument,
  name: Flag.String("name").pipe(Flag.withDescription("Skill name.")),
  json: jsonFlag,
}).pipe(
  Command.withDescription("Delete a bot skill."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const botId = yield* decodeBotId(flags.bot);
      yield* withThreadTools(
        flags,
        Effect.fn("cli.bot.skillDelete")(function* (tools) {
          const result = yield* tools.call(
            "bot_skill_delete",
            { botId, name: flags.name },
            BotSkillDeleteResult,
          );
          if (flags.json) return yield* printJson(result);
          yield* Console.log(`Deleted ${result.name} (skills revision ${result.revision}).`);
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const botToolPolicyCommand = Command.make("tool-policy", {
  ...projectLocationFlags,
  bot: botArgument,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Show a bot's tool policy and enforcement."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const botId = yield* decodeBotId(flags.bot);
      yield* withThreadTools(
        flags,
        Effect.fn("cli.bot.toolPolicy")(function* (tools) {
          const result = yield* tools.call("bot_tool_policy_get", { botId }, BotToolPolicyResult);
          if (flags.json) return yield* printJson(result);
          yield* Console.log(
            `Policy ${result.policy.mode}: readOnly=${result.effective.readOnly} capabilities=${result.effective.allowedCapabilities.join(",")}`,
          );
          for (const note of result.enforcement.enforced) {
            yield* Console.log(`  enforced: ${note}`);
          }
          for (const note of result.enforcement.sandboxDependent) {
            yield* Console.log(`  sandbox: ${note}`);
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
    botLookAroundCommand,
    botLookAroundRunCommand,
    botSuggestionsCommand,
    botSuggestionDismissCommand,
    botSuggestionConvertCommand,
    botUpkeepCommand,
    botUpkeepApplyCommand,
    botUpkeepUndoCommand,
    botTemplatesCommand,
    botTemplatePreviewCommand,
    botTemplateCreateCommand,
    botImportInspectCommand,
    botImportApplyCommand,
    botSkillsCommand,
    botSkillWriteCommand,
    botSkillDeleteCommand,
    botToolPolicyCommand,
  ]),
);

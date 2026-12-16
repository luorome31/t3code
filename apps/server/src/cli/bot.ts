import {
  BotAgentSwitchResult,
  BotGetResult,
  BotGroupDeleteResult,
  BotGroupGetResult,
  BotGroupId,
  BotGroupItemDeleteResult,
  BotGroupItemHandoffResult,
  BotGroupItemId,
  BotGroupItemListResult,
  BotGroupItemUpsertResult,
  BotGroupListResult,
  BotGroupMemberMutationResult,
  BotGroupMessageListResult,
  BotGroupMessageSendResult,
  BotGroupMutationResult,
  BotGroupRoomDeleteResult,
  BotGroupRoomId,
  BotGroupRoomListResult,
  BotGroupRoomMutationResult,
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

const decodeGroupIdValue = Schema.decodeUnknownEffect(BotGroupId);
const decodeGroupId = (value: string) =>
  decodeGroupIdValue(value.trim()).pipe(
    Effect.mapError(() => new ThreadUsageError({ detail: `'${value}' is not a bot group id.` })),
  );

const decodeRoomIdValue = Schema.decodeUnknownEffect(BotGroupRoomId);
const decodeRoomId = (value: string) =>
  decodeRoomIdValue(value.trim()).pipe(
    Effect.mapError(
      () => new ThreadUsageError({ detail: `'${value}' is not a bot group room id.` }),
    ),
  );

const decodeItemIdValue = Schema.decodeUnknownEffect(BotGroupItemId);
const decodeItemId = (value: string) =>
  decodeItemIdValue(value.trim()).pipe(
    Effect.mapError(
      () => new ThreadUsageError({ detail: `'${value}' is not a bot group item id.` }),
    ),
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
const groupArgument = Argument.String("group").pipe(Argument.withDescription("Bot group id."));
const roomArgument = Argument.String("room").pipe(Argument.withDescription("Bot group room id."));
const itemArgument = Argument.String("item").pipe(Argument.withDescription("Bot group item id."));
const groupNameFlag = Flag.String("name").pipe(Flag.withDescription("Group or room name."));
const groupProjectFlag = Flag.String("project").pipe(Flag.withDescription("Home project id."));
const membersFlag = Flag.String("members").pipe(
  Flag.withDescription("Comma-separated member bot ids."),
  Flag.optional,
);
const mentionOnlyFlag = Flag.Boolean("mention-only").pipe(
  Flag.withDescription("Only trigger members mentioned in a room message."),
  Flag.optional,
);
const quietByDefaultFlag = Flag.Boolean("quiet").pipe(
  Flag.withDescription("Keep group automation threads out of the main thread list."),
  Flag.optional,
);
const followUpFlag = Flag.String("follow-up").pipe(
  Flag.withDescription("Busy member follow-up policy: queue or steer."),
  Flag.optional,
);
const roomFlag = Flag.String("room").pipe(
  Flag.withDescription("Bot group room id."),
  Flag.optional,
);
const limitFlag = Flag.String("limit").pipe(
  Flag.withDescription("Maximum messages to list."),
  Flag.optional,
);
const bodyFlag = Flag.String("body").pipe(Flag.withDescription("Item body."), Flag.optional);
const statusFlagForItem = Flag.String("status").pipe(
  Flag.withDescription(
    "Item status (open, in_progress, waiting, needs_you, done, closed). Updates keep the current status when omitted.",
  ),
  Flag.optional,
);
const assigneeFlag = Flag.String("assignee").pipe(
  Flag.withDescription("Assignee: user or a bot id."),
  Flag.optional,
);
const waitingReasonFlag = Flag.String("waiting-reason").pipe(
  Flag.withDescription("Why the item waits."),
  Flag.optional,
);
const toFlag = Flag.String("to").pipe(Flag.withDescription("Handoff target: user or a bot id."));
const noteFlag = Flag.String("note").pipe(Flag.withDescription("Handoff note."), Flag.optional);
const clientRequestFlag = Flag.String("client-request-id").pipe(
  Flag.withDescription("Idempotency key."),
  Flag.optional,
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

const parseMemberIds = Effect.fn("cli.bot.parseMemberIds")(function* (
  value: Option.Option<string>,
) {
  const raw = Option.getOrUndefined(value);
  if (raw === undefined || raw.trim().length === 0) return [];
  return yield* Effect.forEach(
    raw
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part.length > 0),
    decodeBotId,
    { concurrency: 1 },
  );
});

const parseAssignee = Effect.fn("cli.bot.parseAssignee")(function* (value: Option.Option<string>) {
  const raw = Option.getOrUndefined(value);
  if (raw === undefined) return undefined;
  if (raw === "user") return { kind: "user" as const };
  return { kind: "bot" as const, botId: yield* decodeBotId(raw) };
});

const botGroupListCommand = Command.make("group-list", {
  ...projectLocationFlags,
  json: jsonFlag,
}).pipe(
  Command.withDescription("List local bot groups."),
  Command.withHandler((flags) =>
    withThreadTools(
      flags,
      Effect.fn("cli.bot.groupList")(function* (tools) {
        const result = yield* tools.call("bot_group_list", {}, BotGroupListResult);
        if (flags.json) return yield* printJson(result);
        for (const group of result.groups) {
          yield* Console.log(
            `${group.id}  ${group.name}  project ${group.homeProjectId}  members ${group.memberBotIds.length}  mentionOnly=${group.settings.mentionOnly}`,
          );
        }
      }),
    ).pipe(reportThreadErrors),
  ),
);

const botGroupShowCommand = Command.make("group-show", {
  ...projectLocationFlags,
  group: groupArgument,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Show a bot group, its members, and rooms."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const groupId = yield* decodeGroupId(flags.group);
      yield* withThreadTools(
        flags,
        Effect.fn("cli.bot.groupShow")(function* (tools) {
          const result = yield* tools.call("bot_group_get", { groupId }, BotGroupGetResult);
          if (flags.json) return yield* printJson(result);
          const { group, members, rooms } = result;
          yield* Console.log(`${group.id}  ${group.name}`);
          yield* Console.log(`Project: ${group.homeProjectId}`);
          yield* Console.log(
            `Settings: mentionOnly=${group.settings.mentionOnly} quiet=${group.settings.quietByDefault} followUp=${group.settings.followUpPolicy ?? "queue"}`,
          );
          for (const member of members) {
            yield* Console.log(`  member  ${member.botId}  ${member.name}`);
          }
          for (const room of rooms) {
            yield* Console.log(`  room  ${room.id}  ${room.name}`);
          }
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const botGroupCreateCommand = Command.make("group-create", {
  ...projectLocationFlags,
  name: groupNameFlag,
  project: groupProjectFlag,
  members: membersFlag,
  "mention-only": mentionOnlyFlag,
  quiet: quietByDefaultFlag,
  "follow-up": followUpFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Create a local bot group."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const memberBotIds = yield* parseMemberIds(flags.members);
      const mentionOnly = Option.getOrUndefined(flags["mention-only"]);
      const quietByDefault = Option.getOrUndefined(flags.quiet);
      const followUpPolicy = Option.getOrUndefined(flags["follow-up"]);
      const settings = {
        ...(mentionOnly === undefined ? {} : { mentionOnly }),
        ...(quietByDefault === undefined ? {} : { quietByDefault }),
        ...(followUpPolicy === undefined ? {} : { followUpPolicy }),
      };
      yield* withThreadTools(
        flags,
        Effect.fn("cli.bot.groupCreate")(function* (tools) {
          const result = yield* tools.call(
            "bot_group_create",
            {
              name: flags.name,
              homeProjectId: flags.project,
              ...(memberBotIds.length === 0 ? {} : { memberBotIds }),
              ...(Object.keys(settings).length === 0 ? {} : { settings }),
            },
            BotGroupMutationResult,
          );
          if (flags.json) return yield* printJson(result);
          yield* Console.log(`Created ${result.group.id}  ${result.group.name}`);
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const botGroupUpdateCommand = Command.make("group-update", {
  ...projectLocationFlags,
  group: groupArgument,
  name: Flag.String("name").pipe(Flag.withDescription("New group name."), Flag.optional),
  project: Flag.String("project").pipe(Flag.withDescription("New home project id."), Flag.optional),
  members: membersFlag,
  "mention-only": mentionOnlyFlag,
  quiet: quietByDefaultFlag,
  "follow-up": followUpFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Update a bot group's name, project, settings, or members."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const groupId = yield* decodeGroupId(flags.group);
      const memberBotIds =
        flags.members === undefined ? undefined : yield* parseMemberIds(flags.members);
      yield* withThreadTools(
        flags,
        Effect.fn("cli.bot.groupUpdate")(function* (tools) {
          const current = yield* tools.call("bot_group_get", { groupId }, BotGroupGetResult);
          const mentionOnly = Option.getOrUndefined(flags["mention-only"]);
          const quietByDefault = Option.getOrUndefined(flags.quiet);
          const followUpPolicy = Option.getOrUndefined(flags["follow-up"]);
          const settings = {
            mentionOnly: mentionOnly ?? current.group.settings.mentionOnly,
            quietByDefault: quietByDefault ?? current.group.settings.quietByDefault,
            ...(followUpPolicy === undefined
              ? current.group.settings.followUpPolicy === undefined
                ? {}
                : { followUpPolicy: current.group.settings.followUpPolicy }
              : { followUpPolicy }),
          };
          const result = yield* tools.call(
            "bot_group_update",
            {
              id: groupId,
              name: Option.getOrUndefined(flags.name) ?? current.group.name,
              homeProjectId: Option.getOrUndefined(flags.project) ?? current.group.homeProjectId,
              ...(memberBotIds === undefined ? {} : { memberBotIds }),
              settings,
            },
            BotGroupMutationResult,
          );
          if (flags.json) return yield* printJson(result);
          yield* Console.log(`Updated ${result.group.id}  ${result.group.name}`);
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const botGroupDeleteCommand = Command.make("group-delete", {
  ...projectLocationFlags,
  group: groupArgument,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Delete a bot group, its rooms, messages, items, and automations."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const groupId = yield* decodeGroupId(flags.group);
      yield* withThreadTools(
        flags,
        Effect.fn("cli.bot.groupDelete")(function* (tools) {
          const result = yield* tools.call("bot_group_delete", { groupId }, BotGroupDeleteResult);
          if (flags.json) return yield* printJson(result);
          yield* Console.log(`Deleted ${result.groupId}.`);
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const botGroupMemberAddCommand = Command.make("group-member-add", {
  ...projectLocationFlags,
  group: groupArgument,
  bot: botArgument,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Add a bot to a bot group."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const groupId = yield* decodeGroupId(flags.group);
      const botId = yield* decodeBotId(flags.bot);
      yield* withThreadTools(
        flags,
        Effect.fn("cli.bot.groupMemberAdd")(function* (tools) {
          const result = yield* tools.call(
            "bot_group_member_add",
            { groupId, botId },
            BotGroupMemberMutationResult,
          );
          if (flags.json) return yield* printJson(result);
          yield* Console.log(`Added ${botId} to ${result.group.id}.`);
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const botGroupMemberRemoveCommand = Command.make("group-member-remove", {
  ...projectLocationFlags,
  group: groupArgument,
  bot: botArgument,
  json: jsonFlag,
}).pipe(
  Command.withDescription(
    "Remove a bot from a group, cancelling its unfinished group runs and disabling its group automations.",
  ),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const groupId = yield* decodeGroupId(flags.group);
      const botId = yield* decodeBotId(flags.bot);
      yield* withThreadTools(
        flags,
        Effect.fn("cli.bot.groupMemberRemove")(function* (tools) {
          const result = yield* tools.call(
            "bot_group_member_remove",
            { groupId, botId },
            BotGroupMemberMutationResult,
          );
          if (flags.json) return yield* printJson(result);
          yield* Console.log(`Removed ${botId} from ${result.group.id}.`);
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const botGroupRoomListCommand = Command.make("group-room-list", {
  ...projectLocationFlags,
  group: Flag.String("group").pipe(Flag.withDescription("Bot group id."), Flag.optional),
  json: jsonFlag,
}).pipe(
  Command.withDescription("List bot group rooms with member states and group items."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const groupId =
        Option.getOrUndefined(flags.group) === undefined
          ? undefined
          : yield* decodeGroupId(Option.getOrUndefined(flags.group)!);
      yield* withThreadTools(
        flags,
        Effect.fn("cli.bot.groupRoomList")(function* (tools) {
          const result = yield* tools.call(
            "bot_group_room_list",
            groupId === undefined ? {} : { groupId },
            BotGroupRoomListResult,
          );
          if (flags.json) return yield* printJson(result);
          for (const view of result.rooms) {
            yield* Console.log(`${view.room.id}  ${view.room.name}  (${view.room.groupId})`);
            for (const state of view.memberStates) {
              yield* Console.log(`  ${state.botId}  ${state.status}`);
            }
          }
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const botGroupRoomCreateCommand = Command.make("group-room-create", {
  ...projectLocationFlags,
  group: groupArgument,
  name: Flag.String("name").pipe(Flag.withDescription("Room name."), Flag.optional),
  "follow-up": followUpFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Create a room in a bot group."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const groupId = yield* decodeGroupId(flags.group);
      const name = Option.getOrUndefined(flags.name);
      const followUpPolicy = Option.getOrUndefined(flags["follow-up"]);
      yield* withThreadTools(
        flags,
        Effect.fn("cli.bot.groupRoomCreate")(function* (tools) {
          const result = yield* tools.call(
            "bot_group_room_create",
            {
              groupId,
              ...(name === undefined ? {} : { name }),
              ...(followUpPolicy === undefined ? {} : { settings: { followUpPolicy } }),
            },
            BotGroupRoomMutationResult,
          );
          if (flags.json) return yield* printJson(result);
          yield* Console.log(`Room ${result.room.id}  ${result.room.name}`);
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const botGroupRoomDeleteCommand = Command.make("group-room-delete", {
  ...projectLocationFlags,
  room: roomArgument,
  json: jsonFlag,
}).pipe(
  Command.withDescription(
    "Delete a bot group room, its messages, and its room-scoped automations.",
  ),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const roomId = yield* decodeRoomId(flags.room);
      yield* withThreadTools(
        flags,
        Effect.fn("cli.bot.groupRoomDelete")(function* (tools) {
          const result = yield* tools.call(
            "bot_group_room_delete",
            { roomId },
            BotGroupRoomDeleteResult,
          );
          if (flags.json) return yield* printJson(result);
          yield* Console.log(`Deleted room ${result.roomId}.`);
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const botGroupSendCommand = Command.make("group-send", {
  ...projectLocationFlags,
  room: roomArgument,
  message: messageArgument,
  mentions: Flag.String("mentions").pipe(
    Flag.withDescription("Comma-separated member bot ids to mention."),
    Flag.optional,
  ),
  "client-request-id": clientRequestFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Send a message to a bot group room."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const roomId = yield* decodeRoomId(flags.room);
      const text = yield* readMessageArgument(flags.message);
      const mentionBotIds = yield* parseMemberIds(flags.mentions);
      const clientRequestId = Option.getOrUndefined(flags["client-request-id"]);
      yield* withThreadTools(
        flags,
        Effect.fn("cli.bot.groupSend")(function* (tools) {
          const result = yield* tools.call(
            "bot_group_message_send",
            {
              roomId,
              text,
              ...(mentionBotIds.length === 0 ? {} : { mentionBotIds }),
              ...(clientRequestId === undefined ? {} : { clientRequestId }),
            },
            BotGroupMessageSendResult,
          );
          if (flags.json) return yield* printJson(result);
          yield* Console.log(
            `Message ${result.message.id}  ${result.deliveries.length} delivery(s)`,
          );
          for (const delivery of result.deliveries) {
            yield* Console.log(
              `  ${delivery.botId}  ${delivery.status}${delivery.threadId ? `  ${delivery.threadId}` : ""}`,
            );
          }
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const botGroupMessagesCommand = Command.make("group-messages", {
  ...projectLocationFlags,
  room: roomArgument,
  limit: limitFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("List messages in a bot group room."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const roomId = yield* decodeRoomId(flags.room);
      const rawLimit = Option.getOrUndefined(flags.limit);
      const limit = rawLimit === undefined ? undefined : Number(rawLimit);
      if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 200)) {
        return yield* new ThreadUsageError({ detail: "limit must be an integer from 1 to 200." });
      }
      yield* withThreadTools(
        flags,
        Effect.fn("cli.bot.groupMessages")(function* (tools) {
          const result = yield* tools.call(
            "bot_group_messages",
            { roomId, ...(limit === undefined ? {} : { limit }) },
            BotGroupMessageListResult,
          );
          if (flags.json) return yield* printJson(result);
          for (const message of result.messages) {
            const sender = message.senderBotId ?? message.senderKind;
            yield* Console.log(`${message.id}  ${sender}  ${message.createdAt}  ${message.text}`);
          }
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const botGroupItemListCommand = Command.make("group-item-list", {
  ...projectLocationFlags,
  group: Flag.String("group").pipe(Flag.withDescription("Bot group id."), Flag.optional),
  room: roomFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("List shared bot group items and handoffs."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const groupId =
        Option.getOrUndefined(flags.group) === undefined
          ? undefined
          : yield* decodeGroupId(Option.getOrUndefined(flags.group)!);
      const roomId =
        Option.getOrUndefined(flags.room) === undefined
          ? undefined
          : yield* decodeRoomId(Option.getOrUndefined(flags.room)!);
      yield* withThreadTools(
        flags,
        Effect.fn("cli.bot.groupItemList")(function* (tools) {
          const result = yield* tools.call(
            "bot_group_item_list",
            {
              ...(groupId === undefined ? {} : { groupId }),
              ...(roomId === undefined ? {} : { roomId }),
            },
            BotGroupItemListResult,
          );
          if (flags.json) return yield* printJson(result);
          for (const item of result.items) {
            const assignee =
              item.assignee.kind === "bot" ? item.assignee.botId : item.assignee.kind;
            yield* Console.log(`${item.id}  ${item.status}  ${assignee}  ${item.title}`);
          }
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const botGroupItemUpsertCommand = Command.make("group-item-upsert", {
  ...projectLocationFlags,
  group: groupArgument,
  room: roomFlag,
  item: Flag.String("item").pipe(Flag.withDescription("Existing item id."), Flag.optional),
  title: Flag.String("title").pipe(Flag.withDescription("Item title.")),
  body: bodyFlag,
  status: statusFlagForItem,
  assignee: assigneeFlag,
  "waiting-reason": waitingReasonFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription(
    "Create or update a shared bot group item. Updates keep the item's status unless --status is given; new items default to open.",
  ),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const groupId = yield* decodeGroupId(flags.group);
      const roomId =
        Option.getOrUndefined(flags.room) === undefined
          ? undefined
          : yield* decodeRoomId(Option.getOrUndefined(flags.room)!);
      const itemId =
        Option.getOrUndefined(flags.item) === undefined
          ? undefined
          : yield* decodeItemId(Option.getOrUndefined(flags.item)!);
      const assignee = yield* parseAssignee(flags.assignee);
      const body = Option.getOrUndefined(flags.body);
      let waitingReason = Option.getOrUndefined(flags["waiting-reason"]);
      const statusFlag = Option.getOrUndefined(flags.status);
      yield* withThreadTools(
        flags,
        Effect.fn("cli.bot.groupItemUpsert")(function* (tools) {
          let status = statusFlag ?? "open";
          if (statusFlag === undefined && itemId !== undefined) {
            const existing = yield* tools.call(
              "bot_group_item_list",
              { groupId },
              BotGroupItemListResult,
            );
            const found = existing.items.find((item) => item.id === itemId);
            if (found !== undefined) {
              status = found.status;
              if (
                waitingReason === undefined &&
                (found.status === "waiting" || found.status === "needs_you") &&
                found.waitingReason !== undefined
              ) {
                waitingReason = found.waitingReason;
              }
            }
          }
          const result = yield* tools.call(
            "bot_group_item_upsert",
            {
              groupId,
              ...(roomId === undefined ? {} : { roomId }),
              ...(itemId === undefined ? {} : { id: itemId }),
              title: flags.title,
              ...(body === undefined ? {} : { body }),
              status,
              ...(assignee === undefined ? {} : { assignee }),
              ...(waitingReason === undefined ? {} : { waitingReason }),
            },
            BotGroupItemUpsertResult,
          );
          if (flags.json) return yield* printJson(result);
          yield* Console.log(`${result.item.id}  ${result.item.status}  ${result.item.title}`);
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const botGroupItemDeleteCommand = Command.make("group-item-delete", {
  ...projectLocationFlags,
  item: itemArgument,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Delete a shared bot group item."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const itemId = yield* decodeItemId(flags.item);
      yield* withThreadTools(
        flags,
        Effect.fn("cli.bot.groupItemDelete")(function* (tools) {
          const result = yield* tools.call(
            "bot_group_item_delete",
            { itemId },
            BotGroupItemDeleteResult,
          );
          if (flags.json) return yield* printJson(result);
          yield* Console.log(`Deleted ${result.itemId}.`);
        }),
      );
    }).pipe(reportThreadErrors),
  ),
);

const botGroupItemHandoffCommand = Command.make("group-item-handoff", {
  ...projectLocationFlags,
  item: itemArgument,
  to: toFlag,
  note: noteFlag,
  "client-request-id": clientRequestFlag,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Hand off a shared bot group item to the user or a member bot."),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const itemId = yield* decodeItemId(flags.item);
      const target =
        flags.to === "user"
          ? { kind: "user" as const }
          : { kind: "bot" as const, botId: yield* decodeBotId(flags.to) };
      const note = Option.getOrUndefined(flags.note);
      const clientRequestId = Option.getOrUndefined(flags["client-request-id"]);
      yield* withThreadTools(
        flags,
        Effect.fn("cli.bot.groupItemHandoff")(function* (tools) {
          const result = yield* tools.call(
            "bot_group_item_handoff",
            {
              itemId,
              to: target,
              ...(note === undefined ? {} : { note }),
              ...(clientRequestId === undefined ? {} : { clientRequestId }),
            },
            BotGroupItemHandoffResult,
          );
          if (flags.json) return yield* printJson(result);
          yield* Console.log(`${result.handoff.id}  ${result.item.status}  ${result.item.title}`);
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
    botGroupListCommand,
    botGroupShowCommand,
    botGroupCreateCommand,
    botGroupUpdateCommand,
    botGroupDeleteCommand,
    botGroupMemberAddCommand,
    botGroupMemberRemoveCommand,
    botGroupRoomListCommand,
    botGroupRoomCreateCommand,
    botGroupRoomDeleteCommand,
    botGroupSendCommand,
    botGroupMessagesCommand,
    botGroupItemListCommand,
    botGroupItemUpsertCommand,
    botGroupItemDeleteCommand,
    botGroupItemHandoffCommand,
  ]),
);

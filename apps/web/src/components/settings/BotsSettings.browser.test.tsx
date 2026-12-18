import * as Effect from "effect/Effect";
import { Atom } from "effect/reactivity";
import {
  BotError,
  BotGroupId,
  BotGroupItemHandoffId,
  BotGroupItemId,
  BotGroupMessageId,
  BotGroupRoomId,
  BotId,
  DEFAULT_UNIFIED_SETTINGS,
  EnvironmentId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ScheduledTaskId,
  ThreadId,
  type Bot,
  type BotGroup,
  type BotGroupItem,
  type BotGroupItemHandoff,
  type BotGroupItemHandoffInput,
  type BotGroupItemUpsertInput,
  type BotGroupMessage,
  type BotGroupMessageSendInput,
  type BotGroupRoom,
  type BotGroupRoomUpsertInput,
  type BotGroupUpsertInput,
  type BotHomeFile,
  type BotImportPlan,
  type BotTemplatePreviewResult,
  type BotTemplateSummary,
  type BotThreadAssociation,
  type ScheduledTask,
  type ScheduledTaskUpsertInput,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { ConfirmDialogHost } from "../ConfirmDialogHost";
import { BotsSettings } from "./BotsSettings";

const environmentId = EnvironmentId.make("laptop");
const projectId = ProjectId.make("project");
const botId = BotId.make("triage");
const homeThreadId = ThreadId.make("home-thread");
const workerThreadId = ThreadId.make("worker-thread");
const scheduledThreadId = ThreadId.make("scheduled-thread");

const bot: Bot = {
  id: botId,
  name: "Triage",
  purpose: "Watch issues",
  homeProjectId: projectId,
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
  runtimeMode: "full-access",
  interactionMode: "default",
  workspaceStrategy: { type: "root" },
  createdAt: "2026-09-17T00:00:00.000Z",
  updatedAt: "2026-09-17T00:00:00.000Z",
};

const helperBot: Bot = {
  ...bot,
  id: BotId.make("helper"),
  name: "Helper",
};

const groupId = BotGroupId.make("group-launch");
const roomId = BotGroupRoomId.make("room-launch");
const groupItemId = BotGroupItemId.make("group-item-seed");
const groupTaskId = ScheduledTaskId.make("group-task-seed");

const associations: ReadonlyArray<BotThreadAssociation> = [
  {
    botId,
    threadId: homeThreadId,
    kind: "home",
    updatedAt: "2026-09-17T03:00:00.000Z",
  },
  {
    botId,
    threadId: workerThreadId,
    kind: "worker",
    updatedAt: "2026-09-17T02:00:00.000Z",
  },
  {
    botId,
    threadId: scheduledThreadId,
    kind: "scheduled",
    updatedAt: "2026-09-17T01:00:00.000Z",
  },
];

function homeFile(
  kind: BotHomeFile["kind"],
  revision: number,
  content: string,
  updatedAt = "2026-09-17T01:00:00.000Z",
): BotHomeFile {
  return { botId, kind, content, revision, contentHash: `hash-${revision}`, updatedAt };
}

const templateSummary: BotTemplateSummary = {
  id: "code-reviewer",
  version: 1,
  name: "Code Reviewer",
  description: "Watches recent changes.",
  purpose: "Review recent changes.",
};

const templatePreview: BotTemplatePreviewResult = {
  template: templateSummary,
  name: "Code Reviewer",
  purpose: "Review recent changes.",
  files: [{ path: "soul.md", content: "# Code Reviewer", bytes: 15 }],
  tasks: [
    {
      title: "Morning review",
      prompt: "Review open changes.",
      schedule: { type: "fixed_time", timeOfDay: "09:30", weekdays: [1, 2, 3, 4, 5] },
      enabled: false,
    },
  ],
  requiresHomeProjectId: true,
};

const importPlan: BotImportPlan = {
  sourcePath: "/tmp/bot-folder",
  layout: "orca",
  files: [
    {
      kind: "soul",
      sourcePath: "soul.md",
      targetPath: "soul.md",
      content: "Imported soul",
      bytes: 13,
    },
  ],
  tasks: [
    {
      title: "Imported check",
      prompt: "Review imported tasks.",
      schedule: { type: "fixed_time", timeOfDay: "07:15", weekdays: [1, 3, 5] },
    },
  ],
  skipped: [{ sourcePath: "secrets", reason: "credential_file_skipped" }],
  warnings: ["Stopped early"],
  planHash: "plan-hash-1",
  untrusted: true,
  requiresConfirmation: true,
};

const state = vi.hoisted(() => ({
  environmentId: "laptop",
  bots: [] as Bot[],
  threads: [] as BotThreadAssociation[],
  soul: null as unknown as BotHomeFile,
  memory: null as unknown as BotHomeFile,
  templates: [] as BotTemplateSummary[],
  templatePreview: null as unknown as BotTemplatePreviewResult,
  importPlan: null as unknown as BotImportPlan,
  importInspectPending: false,
  refresh: vi.fn(),
  upsert: vi.fn(),
  remove: vi.fn(),
  updateSettings: vi.fn(),
  createTemplate: vi.fn(),
  applyImport: vi.fn(),
  groups: [] as BotGroup[],
  groupRooms: [] as BotGroupRoom[],
  groupMessages: [] as BotGroupMessage[],
  groupItems: [] as BotGroupItem[],
  groupHandoffs: [] as BotGroupItemHandoff[],
  groupTasks: [] as ScheduledTask[],
  upsertGroup: vi.fn(),
  deleteGroup: vi.fn(),
  addGroupMember: vi.fn(),
  removeGroupMember: vi.fn(),
  upsertGroupRoom: vi.fn(),
  deleteGroupRoom: vi.fn(),
  sendGroupMessage: vi.fn(),
  upsertGroupItem: vi.fn(),
  deleteGroupItem: vi.fn(),
  handoffGroupItem: vi.fn(),
  setGroupTaskEnabled: vi.fn(),
  runGroupTaskNow: vi.fn(),
  deleteGroupTask: vi.fn(),
  upsertGroupTask: vi.fn(),
  groupSequence: 0,
  botsEnabled: true,
  queryVersion: 0,
  queryListeners: new Set<() => void>(),
}));

function notifyQueryChange() {
  state.queryVersion += 1;
  for (const listener of state.queryListeners) listener();
}

const providersAtom = Atom.make([
  {
    instanceId: ProviderInstanceId.make("codex"),
    driver: ProviderDriverKind.make("codex"),
    displayName: "Codex",
    enabled: true,
    installed: true,
    version: "test-version",
    status: "ready",
    availability: "available",
    auth: { status: "authenticated" },
    checkedAt: "2026-09-17T00:00:00.000Z",
    models: [{ slug: "gpt-5.4", name: "GPT-5.4", isDefault: true, isLegacy: false }],
    skills: [],
    slashCommands: [],
    setup: { canAuthenticate: true, canInstall: false },
  },
] as never);

const permissions = new Map<string, Atom.Writable<boolean>>();

function setup() {
  state.environmentId = environmentId;
  state.bots = [bot];
  state.threads = [...associations];
  state.soul = homeFile("soul", 2, "Soul v2");
  state.memory = homeFile("memory", 2, "Memory v2");
  state.templates = [templateSummary];
  state.templatePreview = templatePreview;
  state.importPlan = importPlan;
  state.importInspectPending = false;
  state.queryVersion = 0;
  state.queryListeners.clear();
  state.refresh.mockReset().mockImplementation(() => {
    notifyQueryChange();
  });
  state.upsert.mockReset().mockReturnValue(Effect.succeed({ bot }));
  state.remove.mockReset().mockReturnValue(Effect.succeed({ botId }));
  state.updateSettings.mockReset();
  state.createTemplate.mockReset().mockReturnValue(
    Effect.succeed({
      bot,
      preview: templatePreview,
      soul: state.soul,
      memory: state.memory,
      createdTaskIds: [ScheduledTaskId.make("task-1")],
    }),
  );
  state.applyImport.mockReset().mockReturnValue(
    Effect.succeed({
      botId,
      importId: "import-1",
      plan: importPlan,
      appliedFiles: ["soul.md"],
      createdTaskIds: [ScheduledTaskId.make("task-2")],
    }),
  );
  state.groups = [];
  state.groupRooms = [];
  state.groupMessages = [];
  state.groupItems = [];
  state.groupHandoffs = [];
  state.groupTasks = [];
  state.groupSequence = 0;
  state.upsertGroup
    .mockReset()
    .mockImplementation((_context: unknown, payload: { readonly input: BotGroupUpsertInput }) => {
      const input = payload.input;
      const existing =
        input.id === undefined ? undefined : state.groups.find((group) => group.id === input.id);
      const settings: BotGroup["settings"] = {
        mentionOnly: input.settings?.mentionOnly ?? existing?.settings.mentionOnly ?? true,
        quietByDefault: input.settings?.quietByDefault ?? existing?.settings.quietByDefault ?? true,
        ...(input.settings?.followUpPolicy === undefined
          ? existing?.settings.followUpPolicy === undefined
            ? {}
            : { followUpPolicy: existing.settings.followUpPolicy }
          : input.settings.followUpPolicy === null
            ? {}
            : { followUpPolicy: input.settings.followUpPolicy }),
      };
      const group: BotGroup = {
        id: input.id ?? BotGroupId.make(`group-${++state.groupSequence}`),
        name: input.name,
        homeProjectId: input.homeProjectId,
        memberBotIds: input.memberBotIds ?? existing?.memberBotIds ?? [],
        settings,
        createdAt: existing?.createdAt ?? "2026-09-17T07:00:00.000Z",
        updatedAt: "2026-09-17T07:00:00.000Z",
      };
      state.groups = existing
        ? state.groups.map((entry) => (entry.id === group.id ? group : entry))
        : [...state.groups, group];
      notifyQueryChange();
      return Effect.succeed({ group });
    });
  state.deleteGroup
    .mockReset()
    .mockImplementation(
      (_context: unknown, payload: { readonly input: { readonly groupId: BotGroupId } }) => {
        const id = payload.input.groupId;
        const roomIds = new Set(
          state.groupRooms.filter((room) => room.groupId === id).map((room) => room.id),
        );
        state.groups = state.groups.filter((group) => group.id !== id);
        state.groupRooms = state.groupRooms.filter((room) => room.groupId !== id);
        state.groupMessages = state.groupMessages.filter((message) => !roomIds.has(message.roomId));
        state.groupItems = state.groupItems.filter((item) => item.groupId !== id);
        state.groupHandoffs = state.groupHandoffs.filter((handoff) => handoff.groupId !== id);
        state.groupTasks = state.groupTasks.filter((task) => task.groupId !== id);
        notifyQueryChange();
        return Effect.succeed({ groupId: id });
      },
    );
  state.addGroupMember
    .mockReset()
    .mockImplementation(
      (
        _context: unknown,
        payload: { readonly input: { readonly groupId: BotGroupId; readonly botId: BotId } },
      ) => {
        const existing = state.groups.find((group) => group.id === payload.input.groupId)!;
        const group: BotGroup = {
          ...existing,
          memberBotIds: existing.memberBotIds.includes(payload.input.botId)
            ? existing.memberBotIds
            : [...existing.memberBotIds, payload.input.botId],
          updatedAt: "2026-09-17T07:00:00.000Z",
        };
        state.groups = state.groups.map((entry) => (entry.id === group.id ? group : entry));
        notifyQueryChange();
        return Effect.succeed({ group });
      },
    );
  state.removeGroupMember
    .mockReset()
    .mockImplementation(
      (
        _context: unknown,
        payload: { readonly input: { readonly groupId: BotGroupId; readonly botId: BotId } },
      ) => {
        const existing = state.groups.find((group) => group.id === payload.input.groupId)!;
        const group: BotGroup = {
          ...existing,
          memberBotIds: existing.memberBotIds.filter((id) => id !== payload.input.botId),
          updatedAt: "2026-09-17T07:00:00.000Z",
        };
        state.groups = state.groups.map((entry) => (entry.id === group.id ? group : entry));
        notifyQueryChange();
        return Effect.succeed({ group });
      },
    );
  state.upsertGroupRoom
    .mockReset()
    .mockImplementation(
      (_context: unknown, payload: { readonly input: BotGroupRoomUpsertInput }) => {
        const input = payload.input;
        const existing =
          input.id === undefined
            ? undefined
            : state.groupRooms.find((room) => room.id === input.id);
        const settings: BotGroupRoom["settings"] =
          input.settings === undefined
            ? (existing?.settings ?? {})
            : input.settings.followUpPolicy === undefined
              ? (existing?.settings ?? {})
              : input.settings.followUpPolicy === null
                ? {}
                : { followUpPolicy: input.settings.followUpPolicy };
        const room: BotGroupRoom = {
          id: input.id ?? BotGroupRoomId.make(`group-room-${++state.groupSequence}`),
          groupId: input.groupId,
          name: input.name ?? existing?.name ?? "Room",
          settings,
          createdAt: existing?.createdAt ?? "2026-09-17T07:00:00.000Z",
          updatedAt: "2026-09-17T07:00:00.000Z",
        };
        state.groupRooms = existing
          ? state.groupRooms.map((entry) => (entry.id === room.id ? room : entry))
          : [...state.groupRooms, room];
        notifyQueryChange();
        return Effect.succeed({ room });
      },
    );
  state.deleteGroupRoom
    .mockReset()
    .mockImplementation(
      (_context: unknown, payload: { readonly input: { readonly roomId: BotGroupRoomId } }) => {
        const id = payload.input.roomId;
        state.groupRooms = state.groupRooms.filter((room) => room.id !== id);
        state.groupMessages = state.groupMessages.filter((message) => message.roomId !== id);
        state.groupTasks = state.groupTasks.filter((task) => task.roomId !== id);
        notifyQueryChange();
        return Effect.succeed({ roomId: id });
      },
    );
  state.sendGroupMessage
    .mockReset()
    .mockImplementation(
      (_context: unknown, payload: { readonly input: BotGroupMessageSendInput }) => {
        const input = payload.input;
        const room = state.groupRooms.find((entry) => entry.id === input.roomId);
        const group = state.groups.find((entry) => entry.id === room?.groupId);
        const mentionBotIds = input.mentionBotIds ?? [];
        const targetBotIds =
          mentionBotIds.length > 0
            ? mentionBotIds
            : group?.settings.mentionOnly === false
              ? (group?.memberBotIds ?? []).slice(0, 5)
              : [];
        const message: BotGroupMessage = {
          id: BotGroupMessageId.make(`group-message-${++state.groupSequence}`),
          groupId: group?.id ?? groupId,
          roomId: input.roomId,
          senderKind: "user",
          text: input.text,
          mentionBotIds,
          targetBotIds,
          ...(input.clientRequestId === undefined
            ? {}
            : { clientRequestId: input.clientRequestId }),
          chainDepth: 0,
          createdAt: "2026-09-17T07:05:00.000Z",
        };
        state.groupMessages = [...state.groupMessages, message];
        const deliveries = targetBotIds.map((id) => ({
          botId: id,
          status: "running" as const,
          delivery: "started" as const,
        }));
        notifyQueryChange();
        return Effect.succeed({ message, deliveries });
      },
    );
  state.upsertGroupItem
    .mockReset()
    .mockImplementation(
      (_context: unknown, payload: { readonly input: BotGroupItemUpsertInput }) => {
        const input = payload.input;
        const existing =
          input.id === undefined
            ? undefined
            : state.groupItems.find((item) => item.id === input.id);
        const now = "2026-09-17T07:10:00.000Z";
        const waiting = input.status === "waiting" || input.status === "needs_you";
        const terminal = input.status === "done" || input.status === "closed";
        const roomId = input.roomId ?? existing?.roomId;
        const waitingReason = input.waitingReason ?? existing?.waitingReason;
        const item: BotGroupItem = {
          id: input.id ?? BotGroupItemId.make(`group-item-${++state.groupSequence}`),
          groupId: input.groupId,
          ...(roomId === undefined ? {} : { roomId }),
          title: input.title,
          body: input.body ?? existing?.body ?? "",
          status: input.status,
          ...(waiting && waitingReason !== undefined ? { waitingReason } : {}),
          suggestedReplies:
            input.suggestedReplies ?? (waiting ? (existing?.suggestedReplies ?? []) : []),
          assignee: input.assignee ?? existing?.assignee ?? { kind: "user" },
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
          ...(terminal ? { closedAt: existing?.closedAt ?? now } : {}),
        };
        state.groupItems = existing
          ? state.groupItems.map((entry) => (entry.id === item.id ? item : entry))
          : [...state.groupItems, item];
        notifyQueryChange();
        return Effect.succeed({ item });
      },
    );
  state.deleteGroupItem
    .mockReset()
    .mockImplementation(
      (_context: unknown, payload: { readonly input: { readonly itemId: BotGroupItemId } }) => {
        state.groupItems = state.groupItems.filter((item) => item.id !== payload.input.itemId);
        state.groupHandoffs = state.groupHandoffs.filter(
          (handoff) => handoff.itemId !== payload.input.itemId,
        );
        notifyQueryChange();
        return Effect.succeed({ itemId: payload.input.itemId });
      },
    );
  state.handoffGroupItem
    .mockReset()
    .mockImplementation(
      (_context: unknown, payload: { readonly input: BotGroupItemHandoffInput }) => {
        const input = payload.input;
        const current = state.groupItems.find((item) => item.id === input.itemId)!;
        const now = "2026-09-17T07:15:00.000Z";
        let status = current.status;
        let waitingReason = current.waitingReason;
        let suggestedReplies = current.suggestedReplies;
        if (input.to.kind === "user") {
          status = "needs_you";
          waitingReason = current.waitingReason ?? input.note ?? "Waiting for the user.";
        }
        if (
          input.to.kind === "bot" &&
          (current.status === "needs_you" || current.status === "waiting")
        ) {
          status = "in_progress";
          waitingReason = undefined;
          suggestedReplies = [];
        }
        const { waitingReason: _previousWaitingReason, ...currentBase } = current;
        const item: BotGroupItem = {
          ...currentBase,
          status,
          suggestedReplies,
          assignee: input.to,
          updatedAt: now,
          ...(waitingReason === undefined ? {} : { waitingReason }),
        };
        const handoff: BotGroupItemHandoff = {
          id: BotGroupItemHandoffId.make(`handoff-${++state.groupSequence}`),
          itemId: current.id,
          groupId: current.groupId,
          from: current.assignee,
          to: input.to,
          ...(input.note === undefined || input.note.trim().length === 0
            ? {}
            : { note: input.note.trim() }),
          createdAt: now,
        };
        state.groupItems = state.groupItems.map((entry) => (entry.id === item.id ? item : entry));
        state.groupHandoffs = [...state.groupHandoffs, handoff];
        notifyQueryChange();
        return Effect.succeed({ item, handoff });
      },
    );
  state.setGroupTaskEnabled.mockReset().mockImplementation(
    (
      _context: unknown,
      payload: {
        readonly input: { readonly id: ScheduledTaskId; readonly enabled: boolean };
      },
    ) => {
      const existing = state.groupTasks.find((task) => task.id === payload.input.id)!;
      const task: ScheduledTask = { ...existing, enabled: payload.input.enabled };
      state.groupTasks = state.groupTasks.map((entry) => (entry.id === task.id ? task : entry));
      notifyQueryChange();
      return Effect.succeed({ task });
    },
  );
  state.runGroupTaskNow
    .mockReset()
    .mockImplementation(
      (_context: unknown, payload: { readonly input: { readonly id: ScheduledTaskId } }) => {
        const existing = state.groupTasks.find((task) => task.id === payload.input.id)!;
        const task: ScheduledTask = { ...existing, lastRunStatus: "running" };
        state.groupTasks = state.groupTasks.map((entry) => (entry.id === task.id ? task : entry));
        notifyQueryChange();
        return Effect.succeed({ task });
      },
    );
  state.deleteGroupTask
    .mockReset()
    .mockImplementation(
      (_context: unknown, payload: { readonly input: { readonly id: ScheduledTaskId } }) => {
        state.groupTasks = state.groupTasks.filter((task) => task.id !== payload.input.id);
        notifyQueryChange();
        return Effect.succeed({ id: payload.input.id });
      },
    );
  state.upsertGroupTask
    .mockReset()
    .mockImplementation(
      (_context: unknown, payload: { readonly input: ScheduledTaskUpsertInput }) => {
        const input = payload.input;
        const existing =
          input.id === undefined
            ? undefined
            : state.groupTasks.find((task) => task.id === input.id);
        const now = "2026-09-17T07:20:00.000Z";
        const groupValue =
          input.groupId === undefined
            ? existing?.groupId
            : input.groupId === null
              ? undefined
              : input.groupId;
        const roomValue =
          input.roomId === undefined
            ? existing?.roomId
            : input.roomId === null
              ? undefined
              : input.roomId;
        const botValue =
          input.botId === undefined
            ? existing?.botId
            : input.botId === null
              ? undefined
              : input.botId;
        const precheck =
          input.precheck === undefined
            ? existing?.precheck
            : input.precheck === null
              ? undefined
              : {
                  command: input.precheck.command,
                  timeoutMs: input.precheck.timeoutMs ?? 10_000,
                  maxOutputBytes: input.precheck.maxOutputBytes ?? 16_384,
                };
        const task: ScheduledTask = {
          id: input.id ?? ScheduledTaskId.make(`group-task-${++state.groupSequence}`),
          title: input.title,
          prompt: input.prompt,
          enabled: input.enabled,
          schedule: input.schedule as ScheduledTask["schedule"],
          projectId: input.projectId ?? existing?.projectId ?? projectId,
          ...(botValue === undefined ? {} : { botId: botValue }),
          ...(groupValue === undefined ? {} : { groupId: groupValue }),
          ...(roomValue === undefined ? {} : { roomId: roomValue }),
          threadId: existing?.threadId ?? null,
          workspaceStrategy: input.workspaceStrategy ??
            existing?.workspaceStrategy ?? { type: "root" },
          modelSelection: input.modelSelection ?? existing?.modelSelection ?? bot.modelSelection,
          runtimeMode: input.runtimeMode ?? existing?.runtimeMode ?? "full-access",
          interactionMode: input.interactionMode ?? existing?.interactionMode ?? "default",
          createdBy: "user",
          creationSource: "web",
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
          nextRunAt: existing?.nextRunAt ?? null,
          lastRunAt: existing?.lastRunAt ?? null,
          lastRunStatus: existing?.lastRunStatus ?? "never",
          lastRunError: null,
          runCount: existing?.runCount ?? 0,
          ...(precheck === undefined ? {} : { precheck }),
        };
        state.groupTasks = existing
          ? state.groupTasks.map((entry) => (entry.id === task.id ? task : entry))
          : [...state.groupTasks, task];
        notifyQueryChange();
        return Effect.succeed({ task });
      },
    );
  state.botsEnabled = true;
  permissions.clear();
  permissions.set(environmentId, Atom.make(true));
}

function seedGroup() {
  const createdAt = "2026-09-17T06:00:00.000Z";
  state.bots = [bot, helperBot];
  state.groups = [
    {
      id: groupId,
      name: "Launch",
      homeProjectId: projectId,
      memberBotIds: [botId, helperBot.id],
      settings: { mentionOnly: true, quietByDefault: false, followUpPolicy: "queue" },
      createdAt,
      updatedAt: createdAt,
    },
  ];
  state.groupRooms = [
    {
      id: roomId,
      groupId,
      name: "Launch room",
      settings: { followUpPolicy: "steer" },
      createdAt,
      updatedAt: createdAt,
    },
  ];
  state.groupMessages = [
    {
      id: BotGroupMessageId.make("group-message-seed"),
      groupId,
      roomId,
      senderKind: "bot",
      senderBotId: helperBot.id,
      text: "Ready to help",
      mentionBotIds: [],
      targetBotIds: [],
      chainDepth: 0,
      createdAt: "2026-09-17T06:55:00.000Z",
    },
  ];
  state.groupItems = [
    {
      id: groupItemId,
      groupId,
      roomId,
      title: "Ship release",
      body: "Cut the release candidate",
      status: "waiting",
      waitingReason: "Need approval",
      suggestedReplies: ["Approve", "Hold"],
      assignee: { kind: "bot", botId: helperBot.id },
      createdAt,
      updatedAt: createdAt,
    },
  ];
  state.groupHandoffs = [
    {
      id: BotGroupItemHandoffId.make("handoff-seed"),
      itemId: groupItemId,
      groupId,
      from: { kind: "user" },
      to: { kind: "bot", botId: helperBot.id },
      note: "Please check",
      createdAt: "2026-09-17T06:50:00.000Z",
    },
  ];
  state.groupTasks = [
    {
      id: groupTaskId,
      title: "Daily stand-up",
      prompt: "Post status",
      enabled: true,
      schedule: { type: "cron", expression: "0 9 * * 1-5", timeZone: "UTC" },
      projectId,
      botId,
      groupId,
      roomId,
      threadId: null,
      workspaceStrategy: { type: "root" },
      modelSelection: bot.modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      createdBy: "user",
      creationSource: "web",
      createdAt,
      updatedAt: createdAt,
      nextRunAt: "2026-09-18T09:00:00.000Z",
      lastRunAt: "2026-09-17T09:00:00.000Z",
      lastRunStatus: "skipped",
      lastRunError: "Precheck failed",
      runCount: 3,
      precheck: { command: "test -f ready", timeoutMs: 5000, maxOutputBytes: 4096 },
      lastPrecheck: {
        status: "skipped",
        exitCode: 1,
        output: "missing marker",
        outputTruncated: false,
        error: null,
        ranAt: "2026-09-17T09:00:00.000Z",
      },
    },
  ];
}

function environment() {
  const environmentId = EnvironmentId.make(state.environmentId);
  return {
    environmentId,
    label: "Laptop",
    connection: { phase: "connected" },
    serverConfig: {
      environment: { platform: "linux", capabilities: { scheduledTaskPrecheck: true } },
    },
  };
}

vi.mock("@tanstack/react-router", async (original) => {
  const actual = await original<typeof import("@tanstack/react-router")>();
  const { createElement } = await import("react");
  return {
    ...actual,
    Link: (({
      to,
      params,
      search: _search,
      hash: _hash,
      children,
      ...rest
    }: Record<string, unknown> & {
      to?: string;
      params?: Record<string, string>;
      children?: never;
    }) => {
      const href =
        typeof to === "string"
          ? to.replace(/\$([A-Za-z0-9_]+)/g, (_match, key: string) =>
              encodeURIComponent(params?.[key] ?? ""),
            )
          : "#";
      return createElement("a", { ...rest, href }, children as never);
    }) as never,
  };
});

vi.mock(import("../../state/session"), async (original) => ({
  ...(await original()),
  readEnvironmentScope: () => true,
  useEnvironmentScope: () => true,
}));

vi.mock(import("./SettingsScopeContext"), async (original) => {
  const scope = () => {
    const entry = environment();
    return {
      scope: {
        kind: "all",
        label: "All",
        members: [],
        environmentIds: [entry.environmentId],
      },
      environments: [entry],
      connectedEnvironments: [entry],
      environment: entry,
      target: null,
      targets: [],
    };
  };
  return {
    ...(await original()),
    useSettingsScope: scope as never,
  };
});

vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  const marker = (kind: string) => (target: unknown) => ({
    __marker: kind,
    ...(target as object),
  });
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      providersValueAtom: (() => providersAtom) as never,
      botsLive: marker("botsLive") as never,
      botItemsLive: marker("botItemsLive") as never,
      botsTemplatesList: marker("botsTemplatesList") as never,
      botsTemplatePreview: marker("botsTemplatePreview") as never,
      botsImportInspect: marker("botsImportInspect") as never,
      botsGroupsSubscribe: marker("botsGroupsSubscribe") as never,
      botsGroupGet: marker("botsGroupGet") as never,
      botsGroupRoomsSubscribe: marker("botsGroupRoomsSubscribe") as never,
      botsGroupMessagesSubscribe: marker("botsGroupMessagesSubscribe") as never,
      botsGroupItemsSubscribe: marker("botsGroupItemsSubscribe") as never,
      scheduledTasksLive: marker("scheduledTasksLive") as never,
      updateSettings: {
        ...actual.serverEnvironment.updateSettings,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
      },
      upsertBot: {
        ...actual.serverEnvironment.upsertBot,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
        run: state.upsert,
      },
      deleteBot: {
        ...actual.serverEnvironment.deleteBot,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
        run: state.remove,
      },
      botsTemplateCreate: {
        ...actual.serverEnvironment.botsTemplateCreate,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
        run: state.createTemplate,
      },
      botsImportApply: {
        ...actual.serverEnvironment.botsImportApply,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
        run: state.applyImport,
      },
      botsGroupUpsert: {
        ...actual.serverEnvironment.botsGroupUpsert,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
        run: state.upsertGroup,
      },
      botsGroupDelete: {
        ...actual.serverEnvironment.botsGroupDelete,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
        run: state.deleteGroup,
      },
      botsGroupMemberAdd: {
        ...actual.serverEnvironment.botsGroupMemberAdd,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
        run: state.addGroupMember,
      },
      botsGroupMemberRemove: {
        ...actual.serverEnvironment.botsGroupMemberRemove,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
        run: state.removeGroupMember,
      },
      botsGroupRoomUpsert: {
        ...actual.serverEnvironment.botsGroupRoomUpsert,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
        run: state.upsertGroupRoom,
      },
      botsGroupRoomDelete: {
        ...actual.serverEnvironment.botsGroupRoomDelete,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
        run: state.deleteGroupRoom,
      },
      botsGroupMessageSend: {
        ...actual.serverEnvironment.botsGroupMessageSend,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
        run: state.sendGroupMessage,
      },
      botsGroupItemUpsert: {
        ...actual.serverEnvironment.botsGroupItemUpsert,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
        run: state.upsertGroupItem,
      },
      botsGroupItemDelete: {
        ...actual.serverEnvironment.botsGroupItemDelete,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
        run: state.deleteGroupItem,
      },
      botsGroupItemHandoff: {
        ...actual.serverEnvironment.botsGroupItemHandoff,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
        run: state.handoffGroupItem,
      },
      setScheduledTaskEnabled: {
        ...actual.serverEnvironment.setScheduledTaskEnabled,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
        run: state.setGroupTaskEnabled,
      },
      runScheduledTaskNow: {
        ...actual.serverEnvironment.runScheduledTaskNow,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
        run: state.runGroupTaskNow,
      },
      deleteScheduledTask: {
        ...actual.serverEnvironment.deleteScheduledTask,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
        run: state.deleteGroupTask,
      },
      upsertScheduledTask: {
        ...actual.serverEnvironment.upsertScheduledTask,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
        run: state.upsertGroupTask,
      },
    },
  };
});

vi.mock(import("../../state/query"), async (original) => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    state.queryListeners.add(listener);
    return () => {
      state.queryListeners.delete(listener);
    };
  };
  const getSnapshot = () => state.queryVersion;
  return {
    ...(await original()),
    useEnvironmentQuery: ((request: unknown) => {
      useSyncExternalStore(subscribe, getSnapshot);
      const refresh = state.refresh;
      const empty = { data: null, error: null, isPending: false, refresh };
      if (request === null || typeof request !== "object" || !("__marker" in request)) {
        return empty;
      }
      const marker = request as {
        __marker: string;
        input?: {
          readonly kind?: string;
          readonly name?: string;
          readonly templateId?: string;
          readonly groupId?: BotGroupId;
          readonly roomId?: BotGroupRoomId;
        };
      };
      switch (marker.__marker) {
        case "botsLive":
          return {
            data: { bots: state.bots, threads: state.threads },
            error: null,
            isPending: false,
            refresh,
          };
        case "botItemsLive":
          return {
            data: { items: [] },
            error: null,
            isPending: false,
            refresh,
          };
        case "botsTemplatesList":
          return {
            data: { templates: state.templates },
            error: null,
            isPending: false,
            refresh,
          };
        case "botsTemplatePreview":
          return { data: state.templatePreview, error: null, isPending: false, refresh };
        case "botsImportInspect":
          return {
            data: state.importPlan,
            error: null,
            isPending: state.importInspectPending,
            refresh,
          };
        case "botsGroupsSubscribe":
          return { data: { groups: state.groups }, error: null, isPending: false, refresh };
        case "botsGroupGet": {
          const group = state.groups.find((entry) => entry.id === marker.input?.groupId);
          if (group === undefined) {
            return { data: null, error: "Bot group not found", isPending: false, refresh };
          }
          return {
            data: {
              group,
              members: group.memberBotIds.map((memberBotId) => ({
                botId: memberBotId,
                name: state.bots.find((entry) => entry.id === memberBotId)?.name ?? memberBotId,
                addedAt: "2026-09-17T07:00:00.000Z",
              })),
              rooms: state.groupRooms.filter((room) => room.groupId === group.id),
            },
            error: null,
            isPending: false,
            refresh,
          };
        }
        case "botsGroupRoomsSubscribe": {
          const rooms = state.groupRooms
            .filter(
              (room) =>
                marker.input?.groupId === undefined || room.groupId === marker.input.groupId,
            )
            .map((room) => {
              const group = state.groups.find((entry) => entry.id === room.groupId);
              const items = state.groupItems.filter(
                (item) =>
                  item.groupId === room.groupId &&
                  (item.roomId === undefined || item.roomId === room.id),
              );
              const itemIds = new Set(items.map((item) => item.id));
              return {
                room,
                memberStates: (group?.memberBotIds ?? []).map((memberBotId) => ({
                  botId: memberBotId,
                  status: "idle" as const,
                })),
                items,
                handoffs: state.groupHandoffs.filter((handoff) => itemIds.has(handoff.itemId)),
                automations: state.groupTasks.filter(
                  (task) =>
                    task.groupId === room.groupId &&
                    (task.roomId === undefined || task.roomId === room.id),
                ),
              };
            });
          return { data: { rooms }, error: null, isPending: false, refresh };
        }
        case "botsGroupMessagesSubscribe":
          return {
            data: {
              messages: state.groupMessages.filter(
                (message) => message.roomId === marker.input?.roomId,
              ),
            },
            error: null,
            isPending: false,
            refresh,
          };
        case "botsGroupItemsSubscribe":
          return {
            data: {
              items: state.groupItems.filter(
                (item) =>
                  marker.input?.groupId === undefined || item.groupId === marker.input.groupId,
              ),
              handoffs: state.groupHandoffs.filter(
                (handoff) =>
                  marker.input?.groupId === undefined || handoff.groupId === marker.input.groupId,
              ),
            },
            error: null,
            isPending: false,
            refresh,
          };
        case "scheduledTasksLive":
          return {
            data: {
              tasks: state.groupTasks.filter(
                (task) =>
                  marker.input?.groupId === undefined || task.groupId === marker.input.groupId,
              ),
              timeZone: "UTC",
            },
            error: null,
            isPending: false,
            refresh,
          };
        default:
          return empty;
      }
    }) as never,
  };
});

vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  useEnvironment: (() => environment()) as never,
}));

vi.mock(import("../../state/entities"), async (original) => ({
  ...(await original()),
  useProjects: (() => [
    {
      id: projectId,
      environmentId: state.environmentId,
      title: "Project",
      workspaceRoot: "/repo/project",
    },
  ]) as never,
  useThreadShells: (() =>
    state.threads.map((association) => ({
      environmentId: state.environmentId,
      id: association.threadId,
      title:
        association.threadId === homeThreadId
          ? "Home chat"
          : association.threadId === workerThreadId
            ? "Worker chat"
            : "Nightly check",
    }))) as never,
}));

vi.mock(import("../../hooks/useSettings"), async (original) => ({
  ...(await original()),
  useEnvironmentSettings: ((
    _: unknown,
    selector?: (settings: typeof DEFAULT_UNIFIED_SETTINGS) => unknown,
  ) => {
    const settings = { ...DEFAULT_UNIFIED_SETTINGS, botsEnabled: state.botsEnabled };
    return selector ? selector(settings) : settings;
  }) as never,
  useUpdateEnvironmentSettings: (() => state.updateSettings) as never,
}));

describe("BotsSettings", () => {
  it("lists bots and links Open home to the bot home route", async () => {
    setup();
    await using screen = await render(<BotsSettings />);

    await expect.element(screen.getByText("Triage")).toBeVisible();
    await expect.element(screen.getByText("Watch issues")).toBeVisible();
    await expect.element(screen.getByText("Home: Project")).toBeVisible();
    await expect.element(screen.getByText("codex / gpt-5.4")).toBeVisible();

    const openHomeLink = screen.getByRole("link", { name: "Open home" });
    await expect.element(openHomeLink).toBeVisible();
    await expect.element(openHomeLink).toHaveAttribute("href", "/bots/laptop/triage");
  });

  it("creates bots with a request id and edits existing bots with their id", async () => {
    setup();
    await using screen = await render(<BotsSettings />);
    await userEvent.click(screen.getByRole("button", { name: "New bot" }));
    let dialog = page.getByRole("dialog");
    await userEvent.type(dialog.getByLabelText("Name"), "Builder");
    await userEvent.click(dialog.getByRole("button", { name: "Create bot", exact: true }));
    await vi.waitFor(() =>
      expect(state.upsert).toHaveBeenCalledWith(expect.anything(), {
        environmentId,
        input: expect.objectContaining({
          clientRequestId: expect.any(String),
          name: "Builder",
          homeProjectId: projectId,
          modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
        }),
      }),
    );
    const createdInput = state.upsert.mock.calls[0]?.[1]?.input;
    expect(createdInput).not.toHaveProperty("id");
    expect(createdInput).not.toHaveProperty("requireExisting");

    await userEvent.click(screen.getByRole("button", { name: "Actions for Triage" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Edit", exact: true }));
    dialog = page.getByRole("dialog");
    await userEvent.click(dialog.getByRole("button", { name: "Save bot", exact: true }));
    await vi.waitFor(() =>
      expect(state.upsert).toHaveBeenLastCalledWith(expect.anything(), {
        environmentId,
        input: expect.objectContaining({
          id: botId,
          requireExisting: true,
          name: "Triage",
        }),
      }),
    );
    expect(state.upsert.mock.calls.at(-1)?.[1]?.input).not.toHaveProperty("clientRequestId");
  });

  it("keeps bot creation and actions disabled when the caller cannot operate", async () => {
    setup();
    state.environmentId = "laptop-readonly";
    permissions.set(EnvironmentId.make(state.environmentId), Atom.make(false));
    await using screen = await render(<BotsSettings />);
    await expect.element(screen.getByRole("button", { name: "New bot" })).toBeDisabled();
    await expect.element(screen.getByRole("button", { name: "From template" })).toBeDisabled();
    await expect.element(screen.getByRole("button", { name: "Actions for Triage" })).toBeDisabled();
    await expect
      .element(screen.getByRole("link", { name: "Open home" }))
      .toHaveAttribute("href", "/bots/laptop-readonly/triage");
  });

  it("toggles bots for an environment and hides the bot list while disabled", async () => {
    setup();
    await using screen = await render(<BotsSettings />);
    await userEvent.click(screen.getByRole("switch", { name: "Enable bots" }));
    await vi.waitFor(() =>
      expect(state.updateSettings).toHaveBeenCalledWith({ botsEnabled: false }),
    );
    expect(state.updateSettings).toHaveBeenCalledTimes(1);
  });

  it("shows the disabled notice instead of bots when an environment disables them", async () => {
    setup();
    state.botsEnabled = false;
    await using screen = await render(<BotsSettings />);
    await expect.element(screen.getByText("Bots are disabled")).toBeVisible();
    await expect.element(screen.getByRole("switch", { name: "Enable bots" })).not.toBeChecked();
    await expect.element(screen.getByText("Triage")).not.toBeInTheDocument();
  });

  it("previews a template and creates a bot from it", async () => {
    setup();
    await using screen = await render(<BotsSettings />);
    await userEvent.click(screen.getByRole("button", { name: "From template", exact: true }));
    const dialog = page.getByRole("dialog");
    await expect.element(dialog.getByText("Watches recent changes.")).toBeVisible();
    await userEvent.click(dialog.getByRole("button", { name: "Preview Code Reviewer" }));

    await expect.element(dialog.getByText(/soul\.md/)).toBeVisible();
    await expect.element(dialog.getByText("Morning review")).toBeVisible();
    await expect.element(dialog.getByText("Paused")).toBeVisible();
    await expect.element(dialog.getByText("Scheduled tasks are created paused.")).toBeVisible();

    await userEvent.type(
      dialog.getByRole("textbox", { name: /^Name \(optional\)/ }),
      "My Reviewer",
    );
    await userEvent.click(dialog.getByRole("button", { name: "Create bot", exact: true }));
    await vi.waitFor(() =>
      expect(state.createTemplate).toHaveBeenCalledWith(expect.anything(), {
        environmentId,
        input: {
          templateId: "code-reviewer",
          name: "My Reviewer",
          homeProjectId: projectId,
          modelSelection: {
            instanceId: ProviderInstanceId.make("codex"),
            model: "gpt-5.4",
          },
          clientRequestId: expect.any(String),
        },
      }),
    );
    await expect.element(dialog).not.toBeInTheDocument();
  });

  it("inspects a bot folder, handles changed plans, and applies the import", async () => {
    setup();
    await using screen = await render(<BotsSettings />);
    await userEvent.click(screen.getByRole("button", { name: "Actions for Triage" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Import folder…" }));
    const dialog = page.getByRole("dialog");

    await userEvent.fill(dialog.getByLabelText("Bot folder path"), "/tmp/bot-folder");
    await userEvent.click(dialog.getByRole("button", { name: "Inspect", exact: true }));
    await expect.element(dialog.getByText("Orca")).toBeVisible();
    await expect.element(dialog.getByText("Stopped early")).toBeVisible();
    await expect.element(dialog.getByText("Files to import (1)")).toBeVisible();
    await expect.element(dialog.getByText("Tasks to create (1)")).toBeVisible();
    await expect.element(dialog.getByText("Paused")).toBeVisible();
    await expect.element(dialog.getByText("Credentials skipped")).toBeVisible();

    const apply = dialog.getByRole("button", { name: "Apply import", exact: true });
    await expect.element(apply).toBeDisabled();
    state.applyImport.mockReturnValueOnce(
      Effect.fail(new BotError({ reason: "import_changed", botId })),
    );
    await userEvent.click(dialog.getByRole("checkbox"));
    await expect.element(apply).toBeEnabled();
    await userEvent.click(apply);
    await expect
      .element(
        dialog.getByText(
          "The import folder changed since it was inspected. Inspect it again before applying.",
        ),
      )
      .toBeVisible();
    await expect.element(apply).toBeDisabled();
    await expect.element(dialog.getByRole("checkbox")).not.toBeChecked();
    state.importInspectPending = true;
    await userEvent.click(dialog.getByRole("button", { name: "Inspect again", exact: true }));
    await expect.element(apply).toBeDisabled();
    await expect.element(dialog.getByRole("checkbox")).toBeDisabled();
    state.importInspectPending = false;
    state.refresh();
    await expect.element(dialog.getByRole("checkbox")).toBeEnabled();

    await userEvent.click(dialog.getByRole("checkbox"));
    await expect.element(apply).toBeEnabled();
    await userEvent.click(apply);
    await vi.waitFor(() =>
      expect(state.applyImport).toHaveBeenLastCalledWith(expect.anything(), {
        environmentId,
        input: {
          botId,
          path: "/tmp/bot-folder",
          confirmed: true,
          expectedPlanHash: "plan-hash-1",
        },
      }),
    );
    await expect.element(dialog.getByText("Import complete")).toBeVisible();
    await expect.element(dialog.getByText("Files imported: 1")).toBeVisible();
    await expect.element(dialog.getByText("Paused tasks created: 1")).toBeVisible();
  });

  it("only deletes a bot after confirmation", async () => {
    setup();
    await using screen = await render(
      <>
        <BotsSettings />
        <ConfirmDialogHost />
      </>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Actions for Triage" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Delete", exact: true }));
    await expect.element(page.getByRole("alertdialog")).toBeVisible();
    expect(state.remove).not.toHaveBeenCalled();
    await userEvent.click(page.getByRole("button", { name: "Cancel", exact: true }));
    expect(state.remove).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Actions for Triage" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Delete", exact: true }));
    await userEvent.click(page.getByRole("button", { name: "Confirm", exact: true }));
    await vi.waitFor(() =>
      expect(state.remove).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
        environmentId,
        input: { botId },
      }),
    );
  });

  it("creates groups, confirms removed members when editing, and deletes groups after confirmation", async () => {
    setup();
    state.bots = [bot, helperBot];
    await using screen = await render(
      <>
        <BotsSettings />
        <ConfirmDialogHost />
      </>,
    );
    await expect.element(screen.getByText("No bot groups")).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "New group" }));
    let dialog = page.getByRole("dialog");
    await expect.element(dialog.getByRole("heading", { name: "New group" })).toBeVisible();
    await userEvent.fill(dialog.getByLabelText("Name"), "Ops");
    await userEvent.click(dialog.getByRole("checkbox", { name: "Helper" }));
    await userEvent.click(dialog.getByRole("button", { name: "Create group" }));
    await vi.waitFor(() =>
      expect(state.upsertGroup).toHaveBeenCalledWith(expect.anything(), {
        environmentId,
        input: {
          clientRequestId: expect.any(String),
          name: "Ops",
          homeProjectId: projectId,
          memberBotIds: [helperBot.id],
          settings: { mentionOnly: true, quietByDefault: true },
        },
      }),
    );
    const createdId = state.groups[0]!.id;
    await expect.element(screen.getByText("Members: Helper")).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Actions for Ops" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Edit", exact: true }));
    dialog = page.getByRole("dialog");
    await expect.element(dialog.getByRole("heading", { name: "Edit group" })).toBeVisible();
    await userEvent.click(dialog.getByRole("checkbox", { name: "Helper" }));
    await userEvent.click(dialog.getByRole("button", { name: "Save group" }));
    await expect.element(page.getByRole("alertdialog")).toBeVisible();
    await expect
      .element(page.getByRole("alertdialog"))
      .toMatchTextContent(/active runs in this group are interrupted/);
    await userEvent.click(page.getByRole("button", { name: "Cancel", exact: true }));
    expect(state.upsertGroup).toHaveBeenCalledTimes(1);
    await userEvent.click(dialog.getByRole("button", { name: "Save group" }));
    await userEvent.click(page.getByRole("button", { name: "Confirm", exact: true }));
    await vi.waitFor(() =>
      expect(state.upsertGroup).toHaveBeenLastCalledWith(expect.anything(), {
        environmentId,
        input: {
          id: createdId,
          name: "Ops",
          homeProjectId: projectId,
          memberBotIds: [],
          settings: { mentionOnly: true, quietByDefault: true },
        },
      }),
    );
    await expect.element(screen.getByText("Members: No member bots")).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Actions for Ops" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Delete", exact: true }));
    await expect.element(page.getByRole("alertdialog")).toBeVisible();
    await expect
      .element(page.getByRole("alertdialog"))
      .toMatchTextContent(/active runs are interrupted/);
    await userEvent.click(page.getByRole("button", { name: "Cancel", exact: true }));
    expect(state.deleteGroup).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Actions for Ops" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Delete", exact: true }));
    await userEvent.click(page.getByRole("button", { name: "Confirm", exact: true }));
    await vi.waitFor(() =>
      expect(state.deleteGroup).toHaveBeenCalledWith(expect.anything(), {
        environmentId,
        input: { groupId: createdId },
      }),
    );
    await expect.element(screen.getByText("No bot groups")).toBeVisible();
  });

  it("sends a group room message with structured mentions and confirms member removal", async () => {
    setup();
    seedGroup();
    await using screen = await render(
      <>
        <BotsSettings />
        <ConfirmDialogHost />
      </>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Open Launch" }));
    const workspace = page.getByRole("dialog").first();
    await expect
      .element(workspace.getByRole("heading", { name: "Bot group · Launch" }))
      .toBeVisible();
    await expect.element(workspace.getByText("Ready to help")).toBeVisible();

    await userEvent.click(workspace.getByRole("button", { name: "@Triage" }));
    await userEvent.fill(workspace.getByLabelText("Message this room"), "Hello @Helper");
    await expect.element(workspace.getByText("Mentions: @Triage, @Helper")).toBeVisible();
    await userEvent.click(workspace.getByRole("button", { name: "Send message" }));
    await vi.waitFor(() =>
      expect(state.sendGroupMessage).toHaveBeenCalledWith(expect.anything(), {
        environmentId,
        input: {
          roomId,
          text: "Hello @Helper",
          mentionBotIds: [botId, helperBot.id],
          clientRequestId: expect.any(String),
        },
      }),
    );
    await expect.element(workspace.getByText("Hello @Helper")).toBeVisible();
    await expect.element(workspace.getByText("Triage: Started")).toBeVisible();
    await expect.element(workspace.getByText("Helper: Started")).toBeVisible();

    await userEvent.click(workspace.getByRole("button", { name: "Remove Helper" }));
    await expect.element(page.getByRole("alertdialog")).toBeVisible();
    await expect
      .element(page.getByRole("alertdialog"))
      .toMatchTextContent(/items assigned to them move to you/);
    await userEvent.click(page.getByRole("button", { name: "Cancel", exact: true }));
    expect(state.removeGroupMember).not.toHaveBeenCalled();
    await userEvent.click(workspace.getByRole("button", { name: "Remove Helper" }));
    await userEvent.click(page.getByRole("button", { name: "Confirm", exact: true }));
    await vi.waitFor(() =>
      expect(state.removeGroupMember).toHaveBeenCalledWith(expect.anything(), {
        environmentId,
        input: { groupId, botId: helperBot.id },
      }),
    );
    await expect
      .element(workspace.getByRole("button", { name: "Remove Helper" }))
      .not.toBeInTheDocument();
  });

  it("creates, renames, and deletes group rooms with confirmation", async () => {
    setup();
    seedGroup();
    await using screen = await render(
      <>
        <BotsSettings />
        <ConfirmDialogHost />
      </>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Open Launch" }));
    const workspace = page.getByRole("dialog").first();
    await expect
      .element(workspace.getByRole("heading", { name: "Bot group · Launch" }))
      .toBeVisible();

    await userEvent.click(workspace.getByRole("button", { name: "Actions for Launch room" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Edit room", exact: true }));
    let roomDialog = page.getByRole("dialog").last();
    await expect.element(roomDialog.getByRole("heading", { name: "Edit room" })).toBeVisible();
    await userEvent.fill(roomDialog.getByLabelText("Name"), "Triage hub");
    await userEvent.click(roomDialog.getByRole("button", { name: "Save room" }));
    await vi.waitFor(() =>
      expect(state.upsertGroupRoom).toHaveBeenCalledWith(expect.anything(), {
        environmentId,
        input: { id: roomId, groupId, name: "Triage hub", settings: { followUpPolicy: "steer" } },
      }),
    );
    await expect.element(workspace.getByRole("button", { name: "Triage hub" })).toBeVisible();

    await userEvent.click(workspace.getByRole("button", { name: "New room" }));
    roomDialog = page.getByRole("dialog").last();
    await expect.element(roomDialog.getByRole("heading", { name: "New room" })).toBeVisible();
    await userEvent.fill(roomDialog.getByLabelText("Name"), "Standup");
    await userEvent.click(roomDialog.getByRole("button", { name: "Create room" }));
    await vi.waitFor(() =>
      expect(state.upsertGroupRoom).toHaveBeenLastCalledWith(expect.anything(), {
        environmentId,
        input: {
          clientRequestId: expect.any(String),
          groupId,
          name: "Standup",
          settings: {},
        },
      }),
    );
    const createdRoomId = state.groupRooms.find((room) => room.name === "Standup")!.id;
    await expect.element(workspace.getByRole("button", { name: "Standup" })).toBeVisible();

    await userEvent.click(workspace.getByRole("button", { name: "Actions for Standup" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Delete room", exact: true }));
    await expect.element(page.getByRole("alertdialog")).toBeVisible();
    await expect
      .element(page.getByRole("alertdialog"))
      .toMatchTextContent(/tasks for this room are deleted/);
    await userEvent.click(page.getByRole("button", { name: "Cancel", exact: true }));
    expect(state.deleteGroupRoom).not.toHaveBeenCalled();
    await userEvent.click(workspace.getByRole("button", { name: "Actions for Standup" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Delete room", exact: true }));
    await userEvent.click(page.getByRole("button", { name: "Confirm", exact: true }));
    await vi.waitFor(() =>
      expect(state.deleteGroupRoom).toHaveBeenCalledWith(expect.anything(), {
        environmentId,
        input: { roomId: createdRoomId },
      }),
    );
    await expect
      .element(workspace.getByRole("button", { name: "Standup" }))
      .not.toBeInTheDocument();
  });

  it("creates group items, hands them off, and deletes an item after confirmation", async () => {
    setup();
    seedGroup();
    await using screen = await render(
      <>
        <BotsSettings />
        <ConfirmDialogHost />
      </>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Open Launch" }));
    const workspace = page.getByRole("dialog").first();
    await userEvent.click(workspace.getByRole("button", { name: "Items", exact: true }));
    await expect.element(workspace.getByText("Ship release")).toBeVisible();
    await expect.element(workspace.getByText("Approve")).toBeVisible();
    await expect.element(workspace.getByText(/You → @Helper · Please check/)).toBeVisible();

    await userEvent.click(workspace.getByRole("button", { name: "Actions for Ship release" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Delete", exact: true }));
    await expect.element(page.getByRole("alertdialog")).toBeVisible();
    await expect
      .element(page.getByRole("alertdialog"))
      .toMatchTextContent(/handoff history and cannot be undone/);
    await userEvent.click(page.getByRole("button", { name: "Cancel", exact: true }));
    expect(state.deleteGroupItem).not.toHaveBeenCalled();

    await userEvent.click(workspace.getByRole("button", { name: "New item" }));
    let itemDialog = page.getByRole("dialog").last();
    await expect.element(itemDialog.getByRole("heading", { name: "New item" })).toBeVisible();
    await userEvent.fill(itemDialog.getByLabelText("Title"), "Review CI");
    await userEvent.click(itemDialog.getByLabelText("Status"));
    await userEvent.click(page.getByRole("option", { name: "Waiting", exact: true }));
    await userEvent.fill(itemDialog.getByLabelText("Waiting reason"), "Need input");
    await userEvent.fill(itemDialog.getByLabelText("Suggested replies"), "Yes\nNo");
    await userEvent.click(itemDialog.getByLabelText("Assignee"));
    await userEvent.click(page.getByRole("option", { name: "Helper", exact: true }));
    await userEvent.click(itemDialog.getByRole("button", { name: "Create item" }));
    await vi.waitFor(() =>
      expect(state.upsertGroupItem).toHaveBeenCalledWith(expect.anything(), {
        environmentId,
        input: {
          groupId,
          roomId,
          clientRequestId: expect.any(String),
          title: "Review CI",
          body: "",
          status: "waiting",
          waitingReason: "Need input",
          suggestedReplies: ["Yes", "No"],
          assignee: { kind: "bot", botId: helperBot.id },
        },
      }),
    );
    const createdItem = state.groupItems.find((item) => item.title === "Review CI")!;
    await expect.element(workspace.getByText("Review CI")).toBeVisible();

    await userEvent.click(workspace.getByRole("button", { name: "Actions for Review CI" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Hand off item", exact: true }));
    const handoffDialog = page.getByRole("dialog").last();
    await expect
      .element(handoffDialog.getByRole("heading", { name: "Hand off item" }))
      .toBeVisible();
    await userEvent.fill(handoffDialog.getByLabelText(/^Note/), "Please handle");
    await userEvent.click(handoffDialog.getByRole("button", { name: "Hand off", exact: true }));
    await vi.waitFor(() =>
      expect(state.handoffGroupItem).toHaveBeenCalledWith(expect.anything(), {
        environmentId,
        input: {
          itemId: createdItem.id,
          to: { kind: "user" },
          note: "Please handle",
          clientRequestId: expect.any(String),
        },
      }),
    );
    await expect.element(workspace.getByText(/@Helper → You · Please handle/)).toBeVisible();

    await userEvent.click(workspace.getByRole("button", { name: "Actions for Review CI" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Delete", exact: true }));
    await userEvent.click(page.getByRole("button", { name: "Confirm", exact: true }));
    await vi.waitFor(() =>
      expect(state.deleteGroupItem).toHaveBeenCalledWith(expect.anything(), {
        environmentId,
        input: { itemId: createdItem.id },
      }),
    );
    await expect.element(workspace.getByText("Review CI")).not.toBeInTheDocument();
  });

  it("lists, creates, edits, pauses, runs, and deletes group automations", async () => {
    setup();
    seedGroup();
    await using screen = await render(
      <>
        <BotsSettings />
        <ConfirmDialogHost />
      </>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Open Launch" }));
    const workspace = page.getByRole("dialog").first();
    await userEvent.click(workspace.getByRole("button", { name: "Automations", exact: true }));
    await expect.element(workspace.getByText(/Daily stand-up/)).toBeVisible();
    await expect.element(workspace.getByText(/Cron 0 9 \* \* 1-5/)).toBeVisible();
    await expect
      .element(
        workspace.getByText(/Precheck: test -f ready · timeout 5000 ms · max output 4096 bytes/),
      )
      .toBeVisible();
    await expect.element(workspace.getByText("Skipped", { exact: true })).toBeVisible();
    await expect.element(workspace.getByText("Precheck skipped (exit 1)")).toBeVisible();

    let seedArticle = page.elementLocator(
      workspace
        .getByText(/Daily stand-up/)
        .element()
        .closest("article")!,
    );
    await userEvent.click(seedArticle.getByRole("button", { name: "Pause", exact: true }));
    await vi.waitFor(() =>
      expect(state.setGroupTaskEnabled).toHaveBeenCalledWith(expect.anything(), {
        environmentId,
        input: {
          id: groupTaskId,
          enabled: false,
          capabilities: ["cron", "rrule", "precheck"],
        },
      }),
    );
    await userEvent.click(seedArticle.getByRole("button", { name: "Resume", exact: true }));
    await vi.waitFor(() =>
      expect(state.setGroupTaskEnabled).toHaveBeenLastCalledWith(expect.anything(), {
        environmentId,
        input: {
          id: groupTaskId,
          enabled: true,
          capabilities: ["cron", "rrule", "precheck"],
        },
      }),
    );
    await userEvent.click(seedArticle.getByRole("button", { name: "Run now", exact: true }));
    await vi.waitFor(() =>
      expect(state.runGroupTaskNow).toHaveBeenCalledWith(expect.anything(), {
        environmentId,
        input: { id: groupTaskId, capabilities: ["cron", "rrule", "precheck"] },
      }),
    );

    await userEvent.click(workspace.getByRole("button", { name: "New automation" }));
    let automationDialog = page.getByRole("dialog").last();
    await expect
      .element(automationDialog.getByRole("heading", { name: "New group automation" }))
      .toBeVisible();
    await userEvent.fill(automationDialog.getByLabelText("Title"), "Weekly review");
    await userEvent.fill(automationDialog.getByLabelText("Prompt"), "Review open work");
    await userEvent.click(automationDialog.getByRole("button", { name: "Cron", exact: true }));
    await userEvent.fill(automationDialog.getByLabelText("Cron expression"), "0 9 * * 1");
    await userEvent.fill(automationDialog.getByLabelText(/^Time zone/), "Europe/Berlin");
    await userEvent.click(automationDialog.getByRole("switch", { name: "Run a precheck command" }));
    await userEvent.fill(automationDialog.getByLabelText("Command"), "test -f ready");
    await userEvent.click(automationDialog.getByRole("button", { name: "Create automation" }));
    await vi.waitFor(() =>
      expect(state.upsertGroupTask).toHaveBeenCalledWith(expect.anything(), {
        environmentId,
        input: expect.objectContaining({
          title: "Weekly review",
          prompt: "Review open work",
          enabled: true,
          schedule: { type: "cron", expression: "0 9 * * 1", timeZone: "Europe/Berlin" },
          botId,
          groupId,
          roomId,
          precheck: { command: "test -f ready" },
          capabilities: ["cron", "rrule", "precheck"],
          creationSource: "web",
        }),
      }),
    );
    const createdTask = state.groupTasks.find((task) => task.title === "Weekly review")!;
    await expect.element(workspace.getByText(/Weekly review/)).toBeVisible();

    await userEvent.click(workspace.getByRole("button", { name: "Edit Weekly review" }));
    automationDialog = page.getByRole("dialog").last();
    await expect
      .element(automationDialog.getByRole("heading", { name: "Edit group automation" }))
      .toBeVisible();
    await expect
      .element(automationDialog.getByLabelText("Cron expression"))
      .toHaveValue("0 9 * * 1");
    await expect
      .element(automationDialog.getByLabelText(/^Time zone/))
      .toHaveValue("Europe/Berlin");
    await expect.element(automationDialog.getByLabelText("Command")).toHaveValue("test -f ready");
    await userEvent.fill(automationDialog.getByLabelText("Title"), "Weekly review updated");
    await userEvent.click(automationDialog.getByRole("button", { name: "Save automation" }));
    await vi.waitFor(() =>
      expect(state.upsertGroupTask).toHaveBeenLastCalledWith(expect.anything(), {
        environmentId,
        input: expect.objectContaining({
          id: createdTask.id,
          requireExisting: true,
          title: "Weekly review updated",
          groupId,
          roomId,
          botId,
          schedule: { type: "cron", expression: "0 9 * * 1", timeZone: "Europe/Berlin" },
          precheck: createdTask.precheck,
          capabilities: ["cron", "rrule", "precheck"],
          creationSource: "web",
        }),
      }),
    );

    seedArticle = page.elementLocator(
      workspace
        .getByText(/Daily stand-up/)
        .element()
        .closest("article")!,
    );
    await userEvent.click(seedArticle.getByRole("button", { name: "Delete Daily stand-up" }));
    await expect.element(page.getByRole("alertdialog")).toBeVisible();
    expect(state.deleteGroupTask).not.toHaveBeenCalled();
    await userEvent.click(page.getByRole("button", { name: "Confirm", exact: true }));
    await vi.waitFor(() =>
      expect(state.deleteGroupTask).toHaveBeenCalledWith(expect.anything(), {
        environmentId,
        input: { id: groupTaskId },
      }),
    );
    await expect.element(workspace.getByText(/Daily stand-up/)).not.toBeInTheDocument();
  });

  it("edits a whole-group automation without rebinding it to the selected room", async () => {
    setup();
    seedGroup();
    const seed = state.groupTasks[0]!;
    const { roomId: _roomId, ...wholeGroupBase } = seed;
    const wholeGroupTask: ScheduledTask = {
      ...wholeGroupBase,
      id: ScheduledTaskId.make("group-task-whole"),
      title: "Group digest",
      prompt: "Summarize the group",
    };
    state.groupTasks = [wholeGroupTask, seed];
    await using screen = await render(
      <>
        <BotsSettings />
        <ConfirmDialogHost />
      </>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Open Launch" }));
    const workspace = page.getByRole("dialog").first();
    await expect
      .element(workspace.getByRole("heading", { name: "Bot group · Launch" }))
      .toBeVisible();
    await userEvent.click(workspace.getByRole("button", { name: "Automations", exact: true }));

    const article = page.elementLocator(
      workspace
        .getByText(/Group digest/)
        .element()
        .closest("article")!,
    );
    await expect.element(article.getByText("Whole group", { exact: true })).toBeVisible();
    await userEvent.click(article.getByRole("button", { name: "Edit Group digest" }));
    const automationDialog = page.getByRole("dialog").last();
    await expect
      .element(automationDialog.getByRole("heading", { name: "Edit group automation" }))
      .toBeVisible();
    await expect.element(automationDialog.getByLabelText("Room")).toHaveTextContent("Whole group");
    await userEvent.fill(automationDialog.getByLabelText("Title"), "Group digest updated");
    await userEvent.click(automationDialog.getByRole("button", { name: "Save automation" }));
    await vi.waitFor(() =>
      expect(state.upsertGroupTask).toHaveBeenLastCalledWith(expect.anything(), {
        environmentId,
        input: expect.objectContaining({
          id: wholeGroupTask.id,
          requireExisting: true,
          title: "Group digest updated",
          groupId,
          botId,
          roomId: null,
        }),
      }),
    );
    const updated = state.groupTasks.find((task) => task.id === wholeGroupTask.id)!;
    expect(updated).not.toHaveProperty("roomId");
  });
});

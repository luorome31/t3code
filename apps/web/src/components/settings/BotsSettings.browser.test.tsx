import { BOT_TOOL_CAPABILITIES } from "@t3tools/client-runtime/bots";
import * as Effect from "effect/Effect";
import { Atom } from "effect/reactivity";
import {
  BotError,
  BotId,
  BotItemId,
  BotRunId,
  BotSuggestionId,
  DEFAULT_UNIFIED_SETTINGS,
  EnvironmentId,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ScheduledTaskId,
  ThreadId,
  type Bot,
  type BotHomeFile,
  type BotHomeFileRevision,
  type BotImportPlan,
  type BotItem,
  type BotLookAroundView,
  type BotSendResult,
  type BotSkillSummary,
  type BotSuggestion,
  type BotSuggestionConvertInput,
  type BotSuggestionCreateInput,
  type BotSuggestionDismissInput,
  type BotSuggestionUpdateInput,
  type BotTemplatePreviewResult,
  type BotTemplateSummary,
  type BotThreadAssociation,
  type BotToolPolicyResult,
  type BotUpkeepView,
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

function revision(
  kind: BotHomeFileRevision["kind"],
  number: number,
  content: string,
  source: BotHomeFileRevision["source"] = "user",
): BotHomeFileRevision {
  return {
    botId,
    kind,
    revision: number,
    content,
    contentHash: `hash-${number}`,
    createdAt: `2026-09-17T0${number}:00:00.000Z`,
    source,
  };
}

const sendResult: BotSendResult = {
  botId,
  threadId: homeThreadId,
  messageId: MessageId.make("message-1"),
  runId: null,
  status: "queued",
  delivery: "started",
};

const suggestionId = BotSuggestionId.make("suggestion-1");
const dismissedSuggestionId = BotSuggestionId.make("suggestion-2");
const otherSuggestionId = BotSuggestionId.make("suggestion-3");
const convertedItemId = BotItemId.make("item-1");

const newSuggestion: BotSuggestion = {
  id: suggestionId,
  botId,
  title: "Review failing CI",
  summary: "Two checks failed on main.",
  evidence: [
    {
      kind: "thread",
      label: "CI thread",
      threadId: workerThreadId,
    },
  ],
  suggestedAction: "Open the failing checks",
  suggestedActionKind: "create_item",
  status: "new",
  source: "look_around",
  createdAt: "2026-09-17T05:00:00.000Z",
  updatedAt: "2026-09-17T05:00:00.000Z",
};

const dismissedSuggestion: BotSuggestion = {
  id: dismissedSuggestionId,
  botId,
  title: "Dismissed idea",
  summary: "Not useful right now.",
  evidence: [],
  suggestedAction: "Ignore it",
  suggestedActionKind: "none",
  status: "dismissed",
  source: "user",
  createdAt: "2026-09-17T01:00:00.000Z",
  updatedAt: "2026-09-17T02:00:00.000Z",
  dismissedAt: "2026-09-17T02:00:00.000Z",
};

const otherSuggestion: BotSuggestion = {
  id: otherSuggestionId,
  botId,
  title: "Follow up later",
  summary: "Check again tomorrow.",
  evidence: [],
  suggestedAction: "Remind the user",
  suggestedActionKind: "none",
  status: "new",
  source: "user",
  createdAt: "2026-09-17T03:00:00.000Z",
  updatedAt: "2026-09-17T03:00:00.000Z",
};

const skillSummary: BotSkillSummary = {
  name: "review",
  description: "Review skill",
  path: "skills/review/SKILL.md",
  bytes: 10,
  contentHash: "skill-hash-1",
};

const convertedItem: BotItem = {
  id: convertedItemId,
  botId,
  title: "Review failing CI",
  body: "Two checks failed on main.",
  status: "open",
  suggestedReplies: [],
  assignee: "bot",
  createdAt: "2026-09-17T05:01:00.000Z",
  updatedAt: "2026-09-17T05:01:00.000Z",
};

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
  soulRevisions: [] as BotHomeFileRevision[],
  memoryRevisions: [] as BotHomeFileRevision[],
  lookAround: null as unknown as BotLookAroundView,
  upkeep: null as unknown as BotUpkeepView,
  suggestions: [] as BotSuggestion[],
  skills: [] as BotSkillSummary[],
  skillsLoading: false,
  skillsError: null as string | null,
  skillContents: {} as Record<string, string>,
  toolPolicy: null as unknown as BotToolPolicyResult,
  templates: [] as BotTemplateSummary[],
  templatePreview: null as unknown as BotTemplatePreviewResult,
  importPlan: null as unknown as BotImportPlan,
  importInspectPending: false,
  refresh: vi.fn(),
  upsert: vi.fn(),
  remove: vi.fn(),
  write: vi.fn(),
  send: vi.fn(),
  updateSettings: vi.fn(),
  setLookAround: vi.fn(),
  runLookAround: vi.fn(),
  createSuggestion: vi.fn(),
  updateSuggestion: vi.fn(),
  dismissSuggestion: vi.fn(),
  convertSuggestion: vi.fn(),
  setUpkeep: vi.fn(),
  runUpkeep: vi.fn(),
  applyUpkeep: vi.fn(),
  undoUpkeep: vi.fn(),
  createTemplate: vi.fn(),
  applyImport: vi.fn(),
  writeSkill: vi.fn(),
  deleteSkill: vi.fn(),
  setToolPolicy: vi.fn(),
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
  state.soulRevisions = [revision("soul", 2, "Soul v2"), revision("soul", 1, "Soul v1", "agent")];
  state.memoryRevisions = [
    revision("memory", 2, "Memory v2", "agent"),
    revision("memory", 1, "Memory v1"),
  ];
  state.lookAround = {
    botId,
    config: {
      enabled: true,
      cadence: { weekdays: [1, 2, 3, 4, 5], startHour: 8, endHour: 20, intervalHours: 4 },
    },
    status: {
      lastRunAt: "2026-09-17T04:00:00.000Z",
      lastStatus: "succeeded",
      lastSuggestionCount: 1,
      readOnly: {
        mode: "server-read-only",
        enforcedBy: "BotService",
        constraints: ["Reads local bot data."],
      },
    },
    nextRunAt: "2026-09-18T08:00:00.000Z",
  };
  state.upkeep = {
    botId,
    config: { enabled: true, frequency: "daily", hour: 3 },
    status: {
      lastRunAt: "2026-09-17T03:00:00.000Z",
      lastStatus: "succeeded",
      lastAppliedRevision: 2,
    },
    nextRunAt: "2026-09-18T03:00:00.000Z",
  };
  state.suggestions = [newSuggestion, otherSuggestion, dismissedSuggestion];
  state.skills = [skillSummary];
  state.skillsLoading = false;
  state.skillsError = null;
  state.skillContents = { review: "Skill body" };
  state.toolPolicy = {
    botId,
    policy: { mode: "inherit", readOnly: false },
    effective: {
      mode: "inherit",
      readOnly: false,
      allowedCapabilities: [...BOT_TOOL_CAPABILITIES],
      deniedCapabilities: [],
    },
    enforcement: {
      enforced: ["Server checks"],
      sandboxDependent: ["Provider sandbox"],
    },
  };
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
  state.write.mockReset().mockReturnValue(Effect.succeed(state.soul));
  state.send.mockReset().mockReturnValue(Effect.succeed(sendResult));
  state.updateSettings.mockReset();
  state.setLookAround.mockReset().mockImplementation(
    (
      _context: unknown,
      payload: {
        readonly input: {
          readonly enabled: boolean;
          readonly cadence: BotLookAroundView["config"]["cadence"];
        };
      },
    ) => {
      state.lookAround = {
        ...state.lookAround,
        config: { enabled: payload.input.enabled, cadence: payload.input.cadence },
      };
      return Effect.succeed(state.lookAround);
    },
  );
  state.runLookAround.mockReset().mockReturnValue(
    Effect.succeed({
      botId,
      status: "succeeded",
      runId: BotRunId.make("run-look-around"),
      suggestionIds: [newSuggestion.id],
      readOnly: state.lookAround.status.readOnly,
    }),
  );
  state.createSuggestion
    .mockReset()
    .mockImplementation(
      (_context: unknown, payload: { readonly input: BotSuggestionCreateInput }) => {
        const created: BotSuggestion = {
          id: BotSuggestionId.make("suggestion-created"),
          botId: payload.input.botId,
          title: payload.input.title,
          summary: payload.input.summary,
          evidence: [...(payload.input.evidence ?? [])],
          suggestedAction: payload.input.suggestedAction,
          suggestedActionKind: payload.input.suggestedActionKind ?? "none",
          status: "new",
          source: "user",
          createdAt: "2026-09-17T06:00:00.000Z",
          updatedAt: "2026-09-17T06:00:00.000Z",
        };
        state.suggestions = [created, ...state.suggestions];
        notifyQueryChange();
        return Effect.succeed({ suggestion: created });
      },
    );
  state.updateSuggestion
    .mockReset()
    .mockImplementation(
      (_context: unknown, payload: { readonly input: BotSuggestionUpdateInput }) => {
        const source =
          state.suggestions.find((entry) => entry.id === payload.input.suggestionId) ??
          newSuggestion;
        const updated: BotSuggestion = {
          ...source,
          title: payload.input.title ?? source.title,
          summary: payload.input.summary ?? source.summary,
          suggestedAction: payload.input.suggestedAction ?? source.suggestedAction,
          suggestedActionKind: payload.input.suggestedActionKind ?? source.suggestedActionKind,
          evidence: payload.input.evidence ?? source.evidence,
          updatedAt: "2026-09-17T05:01:00.000Z",
        };
        state.suggestions = state.suggestions.map((entry) =>
          entry.id === updated.id ? updated : entry,
        );
        notifyQueryChange();
        return Effect.succeed({ suggestion: updated });
      },
    );
  state.dismissSuggestion
    .mockReset()
    .mockImplementation(
      (_context: unknown, payload: { readonly input: BotSuggestionDismissInput }) => {
        const source =
          state.suggestions.find((entry) => entry.id === payload.input.suggestionId) ??
          newSuggestion;
        const dismissed: BotSuggestion = {
          ...source,
          status: "dismissed",
          dismissedAt: "2026-09-17T05:03:00.000Z",
          updatedAt: "2026-09-17T05:03:00.000Z",
        };
        state.suggestions = state.suggestions.map((entry) =>
          entry.id === dismissed.id ? dismissed : entry,
        );
        notifyQueryChange();
        return Effect.succeed({ suggestion: dismissed });
      },
    );
  state.convertSuggestion
    .mockReset()
    .mockImplementation(
      (_context: unknown, payload: { readonly input: BotSuggestionConvertInput }) => {
        const source =
          state.suggestions.find((entry) => entry.id === payload.input.suggestionId) ??
          newSuggestion;
        const converted: BotSuggestion = {
          ...source,
          status: "converted",
          convertedAt: "2026-09-17T05:02:00.000Z",
          ...(payload.input.target === "item"
            ? { convertedItemId }
            : { convertedThreadId: workerThreadId }),
        };
        state.suggestions = state.suggestions.map((entry) =>
          entry.id === converted.id ? converted : entry,
        );
        notifyQueryChange();
        if (payload.input.target === "thread") {
          return Effect.succeed({ suggestion: converted, threadId: workerThreadId });
        }
        return Effect.succeed({
          suggestion: converted,
          item: {
            ...convertedItem,
            title: payload.input.title ?? source.title,
            body: payload.input.body ?? source.summary,
          },
        });
      },
    );
  state.setUpkeep.mockReset().mockImplementation(
    (
      _context: unknown,
      payload: {
        readonly input: {
          readonly enabled?: boolean;
          readonly frequency?: BotUpkeepView["config"]["frequency"];
          readonly hour?: number;
          readonly weekday?: number;
        };
      },
    ) => {
      state.upkeep = {
        ...state.upkeep,
        config: {
          enabled: payload.input.enabled ?? state.upkeep.config.enabled,
          frequency: payload.input.frequency ?? state.upkeep.config.frequency,
          hour: payload.input.hour ?? state.upkeep.config.hour,
          ...(payload.input.weekday === undefined ? {} : { weekday: payload.input.weekday }),
        },
      };
      return Effect.succeed(state.upkeep);
    },
  );
  state.runUpkeep.mockReset().mockReturnValue(
    Effect.succeed({
      botId,
      status: "skipped",
      reason: "proposal_required",
      applied: false,
    }),
  );
  state.applyUpkeep.mockReset().mockImplementation(
    (
      _context: unknown,
      payload: {
        readonly input: {
          readonly content: string;
          readonly expectedRevision?: number;
        };
      },
    ) => {
      const revisionNumber = (state.memory?.revision ?? 0) + 1;
      const memory = homeFile("memory", revisionNumber, payload.input.content);
      state.memory = memory;
      state.memoryRevisions = [
        revision("memory", revisionNumber, payload.input.content, "agent"),
        ...state.memoryRevisions,
      ];
      notifyQueryChange();
      return Effect.succeed({
        botId,
        status: "succeeded",
        applied: true,
        memory,
      });
    },
  );
  state.undoUpkeep.mockReset().mockImplementation(
    (
      _context: unknown,
      payload: {
        readonly input: {
          readonly expectedRevision?: number;
        };
      },
    ) => {
      const revisionNumber = (state.memory?.revision ?? payload.input.expectedRevision ?? 0) + 1;
      const memory = homeFile("memory", revisionNumber, "Memory v1");
      state.memory = memory;
      state.memoryRevisions = [
        revision("memory", revisionNumber, "Memory v1"),
        ...state.memoryRevisions,
      ];
      notifyQueryChange();
      return Effect.succeed({
        botId,
        memory,
        restoredFromRevision: 1,
        runId: BotRunId.make("run-upkeep-undo"),
      });
    },
  );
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
  state.writeSkill.mockReset().mockImplementation(
    (
      _context: unknown,
      payload: {
        readonly input: {
          readonly botId: BotId;
          readonly name: string;
          readonly content: string;
        };
      },
    ) => {
      const skill: BotSkillSummary = {
        name: payload.input.name,
        description: payload.input.name === "review" ? "Review skill" : "Helper skill",
        path: `skills/${payload.input.name}/SKILL.md`,
        bytes: payload.input.content.length,
        contentHash: `skill-hash-${payload.input.name}`,
      };
      state.skillContents[payload.input.name] = payload.input.content;
      const existingIndex = state.skills.findIndex((entry) => entry.name === skill.name);
      state.skills =
        existingIndex === -1
          ? [...state.skills, skill]
          : state.skills.map((entry) => (entry.name === skill.name ? skill : entry));
      notifyQueryChange();
      return Effect.succeed({ botId, skill, revision: 2, manifestHash: "skill-hash-2" });
    },
  );
  state.deleteSkill
    .mockReset()
    .mockImplementation(
      (_context: unknown, payload: { readonly input: { readonly name: string } }) => {
        state.skills = state.skills.filter((entry) => entry.name !== payload.input.name);
        notifyQueryChange();
        return Effect.succeed({
          botId,
          name: payload.input.name,
          revision: 3,
          manifestHash: "skill-hash-3",
        });
      },
    );
  state.setToolPolicy.mockReset().mockImplementation(
    (
      _context: unknown,
      payload: {
        readonly input: {
          readonly policy: BotToolPolicyResult["policy"];
        };
      },
    ) => {
      state.toolPolicy = { ...state.toolPolicy, policy: payload.input.policy };
      return Effect.succeed(state.toolPolicy);
    },
  );
  state.botsEnabled = true;
  permissions.clear();
  permissions.set(environmentId, Atom.make(true));
}

function environment() {
  const environmentId = EnvironmentId.make(state.environmentId);
  return {
    environmentId,
    label: "Laptop",
    connection: { phase: "connected" },
    serverConfig: { environment: { platform: "linux", capabilities: {} } },
  };
}

vi.mock("@tanstack/react-router", async (original) => {
  const actual = await original<typeof import("@tanstack/react-router")>();
  const { createElement } = await import("react");
  return {
    ...actual,
    Link: (({
      to,
      params: _params,
      search: _search,
      hash: _hash,
      children,
      ...rest
    }: Record<string, unknown> & { to?: string; children?: never }) =>
      createElement(
        "a",
        { ...rest, href: typeof to === "string" ? to : "#" },
        children as never,
      )) as never,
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
      botGet: marker("botGet") as never,
      botHomeFile: marker("botHomeFile") as never,
      botHomeFileRevisions: marker("botHomeFileRevisions") as never,
      botsLookAroundGet: marker("botsLookAroundGet") as never,
      botsUpkeepGet: marker("botsUpkeepGet") as never,
      botsSuggestionsSubscribe: marker("botsSuggestionsSubscribe") as never,
      botsSkillsList: marker("botsSkillsList") as never,
      botsSkillRead: marker("botsSkillRead") as never,
      botsToolPolicyGet: marker("botsToolPolicyGet") as never,
      botsTemplatesList: marker("botsTemplatesList") as never,
      botsTemplatePreview: marker("botsTemplatePreview") as never,
      botsImportInspect: marker("botsImportInspect") as never,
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
      writeBotHomeFile: {
        ...actual.serverEnvironment.writeBotHomeFile,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
        run: state.write,
      },
      sendBotMessage: {
        ...actual.serverEnvironment.sendBotMessage,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
        run: state.send,
      },
      botsLookAroundSet: {
        ...actual.serverEnvironment.botsLookAroundSet,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
        run: state.setLookAround,
      },
      botsLookAroundRun: {
        ...actual.serverEnvironment.botsLookAroundRun,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
        run: state.runLookAround,
      },
      botsSuggestionCreate: {
        ...actual.serverEnvironment.botsSuggestionCreate,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
        run: state.createSuggestion,
      },
      botsSuggestionUpdate: {
        ...actual.serverEnvironment.botsSuggestionUpdate,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
        run: state.updateSuggestion,
      },
      botsSuggestionDismiss: {
        ...actual.serverEnvironment.botsSuggestionDismiss,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
        run: state.dismissSuggestion,
      },
      botsSuggestionConvert: {
        ...actual.serverEnvironment.botsSuggestionConvert,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
        run: state.convertSuggestion,
      },
      botsUpkeepSet: {
        ...actual.serverEnvironment.botsUpkeepSet,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
        run: state.setUpkeep,
      },
      botsUpkeepRun: {
        ...actual.serverEnvironment.botsUpkeepRun,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
        run: state.runUpkeep,
      },
      botsUpkeepApply: {
        ...actual.serverEnvironment.botsUpkeepApply,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
        run: state.applyUpkeep,
      },
      botsUpkeepUndo: {
        ...actual.serverEnvironment.botsUpkeepUndo,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
        run: state.undoUpkeep,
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
      botsSkillWrite: {
        ...actual.serverEnvironment.botsSkillWrite,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
        run: state.writeSkill,
      },
      botsSkillDelete: {
        ...actual.serverEnvironment.botsSkillDelete,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
        run: state.deleteSkill,
      },
      botsToolPolicySet: {
        ...actual.serverEnvironment.botsToolPolicySet,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
        run: state.setToolPolicy,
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
        input?: { readonly kind?: string; readonly name?: string; readonly templateId?: string };
      };
      switch (marker.__marker) {
        case "botsLive":
          return {
            data: { bots: state.bots, threads: state.threads },
            error: null,
            isPending: false,
            refresh,
          };
        case "botGet":
          return {
            data:
              state.bots.length === 0
                ? null
                : {
                    bot: state.bots[0],
                    threads: state.threads,
                    soul: state.soul,
                    memory: state.memory,
                  },
            error: null,
            isPending: false,
            refresh,
          };
        case "botHomeFile":
          return {
            data: marker.input?.kind === "memory" ? state.memory : state.soul,
            error: null,
            isPending: false,
            refresh,
          };
        case "botHomeFileRevisions":
          return {
            data: {
              revisions:
                marker.input?.kind === "memory" ? state.memoryRevisions : state.soulRevisions,
            },
            error: null,
            isPending: false,
            refresh,
          };
        case "botsLookAroundGet":
          return { data: state.lookAround, error: null, isPending: false, refresh };
        case "botsUpkeepGet":
          return { data: state.upkeep, error: null, isPending: false, refresh };
        case "botsSuggestionsSubscribe":
          return {
            data: { suggestions: state.suggestions },
            error: null,
            isPending: false,
            refresh,
          };
        case "botsSkillsList":
          if (state.skillsError !== null) {
            return {
              data: null,
              error: state.skillsError,
              isPending: false,
              refresh,
            };
          }
          if (state.skillsLoading) {
            return {
              data: null,
              error: null,
              isPending: true,
              refresh,
            };
          }
          return {
            data: {
              botId,
              revision: 1,
              manifestHash: "skills-hash-1",
              skills: state.skills,
            },
            error: null,
            isPending: false,
            refresh,
          };
        case "botsSkillRead":
          return {
            data: {
              botId,
              name: marker.input?.name ?? "review",
              content: state.skillContents[marker.input?.name ?? ""] ?? "",
              contentHash: "skill-hash-1",
              revision: 1,
            },
            error: null,
            isPending: false,
            refresh,
          };
        case "botsToolPolicyGet":
          return { data: state.toolPolicy, error: null, isPending: false, refresh };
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
  it("lists bots and opens the home view to send a message and switch threads", async () => {
    setup();
    await using screen = await render(<BotsSettings />);

    await expect.element(screen.getByText("Triage")).toBeVisible();
    await expect.element(screen.getByText("Watch issues")).toBeVisible();
    await expect.element(screen.getByText("Home: Project")).toBeVisible();
    await expect.element(screen.getByText("codex / gpt-5.4")).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Open home" }));
    const dialog = page.getByRole("dialog");
    await expect.element(dialog.getByRole("heading", { name: "Bot home · Triage" })).toBeVisible();
    await expect.element(dialog.getByRole("link", { name: "Home chat" })).toBeVisible();
    await expect.element(dialog.getByRole("link", { name: "Worker chat" })).toBeVisible();
    await expect.element(dialog.getByRole("link", { name: /^Nightly check/ })).toBeVisible();
    await expect.element(dialog.getByText("Scheduled")).toBeVisible();

    await userEvent.fill(dialog.getByLabelText("Message"), "Hello bot");
    await userEvent.click(dialog.getByRole("button", { name: "Send", exact: true }));
    await vi.waitFor(() =>
      expect(state.send).toHaveBeenCalledWith(expect.anything(), {
        environmentId,
        input: {
          botId,
          text: "Hello bot",
          mode: "auto",
          clientRequestId: expect.any(String),
        },
      }),
    );
    await expect.element(dialog.getByText("Message sent")).toBeVisible();
    await expect.element(dialog.getByText("Started")).toBeVisible();
    await expect.element(dialog.getByRole("link", { name: "Open thread" })).toBeVisible();
    expect(state.refresh).toHaveBeenCalled();
  });

  it("keeps unsaved home drafts when switching tabs", async () => {
    setup();
    await using screen = await render(<BotsSettings />);
    await userEvent.click(screen.getByRole("button", { name: "Open home" }));
    const dialog = page.getByRole("dialog");
    const message = dialog.getByRole("textbox", { name: "Message", exact: true });
    const soul = dialog.getByRole("textbox", { name: /^Soul \(soul\.md\)/ });
    await userEvent.fill(message, "Unsent message");
    await userEvent.fill(soul, "Draft soul");

    await userEvent.click(dialog.getByRole("button", { name: "Intelligence", exact: true }));
    await expect
      .element(dialog.getByRole("heading", { name: "Look around", exact: true }))
      .toBeVisible();
    await expect.element(message).not.toBeInTheDocument();
    await expect.element(soul).not.toBeInTheDocument();

    await userEvent.click(dialog.getByRole("button", { name: "Home", exact: true }));
    await expect.element(message).toHaveValue("Unsent message");
    await expect.element(soul).toHaveValue("Draft soul");
  });

  it("saves home files with the loaded revision, surfaces conflicts, and restores revisions", async () => {
    setup();
    await using screen = await render(<BotsSettings />);
    await screen.getByRole("button", { name: "Open home" }).click();

    const dialog = page.getByRole("dialog");
    const soul = page.getByRole("textbox", { name: /^Soul \(soul\.md\)/ });
    await expect.element(soul).toHaveValue("Soul v2");
    await userEvent.fill(soul, "Soul v3");
    const soulSection = page.elementLocator(soul.element().closest("section")!);
    const save = soulSection.getByRole("button", { name: "Save", exact: true });
    await userEvent.click(save);
    await vi.waitFor(() =>
      expect(state.write).toHaveBeenCalledWith(expect.anything(), {
        environmentId,
        input: { botId, kind: "soul", content: "Soul v3", expectedRevision: 2 },
      }),
    );
    await expect.element(save).toBeEnabled();

    state.write.mockReturnValue(Effect.fail(new BotError({ reason: "revision_conflict", botId })));
    await userEvent.click(save);
    await expect
      .element(
        dialog
          .getByRole("alert")
          .getByText(
            "Soul (soul.md) changed since you loaded it. Reload the latest version before saving.",
          ),
      )
      .toBeVisible();
    const reload = dialog.getByRole("button", { name: "Reload latest version" });
    await expect.element(reload).toBeVisible();
    await userEvent.click(reload);
    await vi.waitFor(() => expect(state.refresh).toHaveBeenCalled());

    await expect.element(soulSection.getByText("Revision 1", { exact: true })).toBeVisible();
    await userEvent.click(soulSection.getByRole("button", { name: "Restore" }).nth(1));
    await vi.waitFor(() =>
      expect(state.write).toHaveBeenLastCalledWith(expect.anything(), {
        environmentId,
        input: { botId, kind: "soul", content: "Soul v1", expectedRevision: 2 },
      }),
    );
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

  it("keeps bot editors read-only when the caller cannot operate", async () => {
    setup();
    state.environmentId = "laptop-readonly";
    permissions.set(EnvironmentId.make(state.environmentId), Atom.make(false));
    await using screen = await render(<BotsSettings />);
    await expect.element(screen.getByRole("button", { name: "New bot" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Open home" }));
    const dialog = page.getByRole("dialog");
    await expect.element(dialog.getByRole("button", { name: "Send", exact: true })).toBeDisabled();
    const soul = page.getByRole("textbox", { name: /^Soul \(soul\.md\)/ });
    await expect.element(soul).toHaveAttribute("readonly");
    const soulSection = page.elementLocator(soul.element().closest("section")!);
    await expect
      .element(soulSection.getByRole("button", { name: "Save", exact: true }))
      .toBeDisabled();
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

  it("runs look around, manages suggestions, and saves look around settings", async () => {
    setup();
    await using screen = await render(
      <>
        <BotsSettings />
        <ConfirmDialogHost />
      </>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Open home" }));
    const home = page.getByRole("dialog");
    await userEvent.click(home.getByRole("button", { name: "Intelligence", exact: true }));

    const lookAroundSection = page.elementLocator(
      home.getByRole("heading", { name: "Look around", exact: true }).element().closest("section")!,
    );
    await userEvent.click(lookAroundSection.getByRole("switch", { name: "Enable look around" }));
    await userEvent.click(lookAroundSection.getByRole("button", { name: "Save", exact: true }));
    await vi.waitFor(() =>
      expect(state.setLookAround).toHaveBeenCalledWith(expect.anything(), {
        environmentId,
        input: {
          botId,
          enabled: false,
          cadence: {
            weekdays: [1, 2, 3, 4, 5],
            startHour: 8,
            endHour: 20,
            intervalHours: 4,
          },
        },
      }),
    );
    await expect.element(lookAroundSection.getByText("Look around settings saved.")).toBeVisible();
    await expect
      .element(lookAroundSection.getByRole("switch", { name: "Enable look around" }))
      .not.toBeChecked();

    await userEvent.click(lookAroundSection.getByRole("button", { name: "Run now", exact: true }));
    await vi.waitFor(() =>
      expect(state.runLookAround).toHaveBeenCalledWith(expect.anything(), {
        environmentId,
        input: { botId, trigger: "manual" },
      }),
    );
    await expect.element(lookAroundSection.getByText("1 suggestion created.")).toBeVisible();

    const suggestionsSection = page.elementLocator(
      home.getByRole("heading", { name: "Suggestions", exact: true }).element().closest("section")!,
    );
    await expect.element(suggestionsSection.getByText("Review failing CI")).toBeVisible();
    await expect.element(suggestionsSection.getByText("Dismissed idea")).not.toBeInTheDocument();

    await userEvent.click(suggestionsSection.getByRole("button", { name: /^Dismissed \d+$/ }));
    await expect.element(suggestionsSection.getByText("Dismissed idea")).toBeVisible();
    await userEvent.click(suggestionsSection.getByRole("button", { name: /^New \d+$/ }));

    const suggestionArticle = page.elementLocator(
      suggestionsSection.getByText("Review failing CI").element().closest("article")!,
    );
    await userEvent.click(suggestionArticle.getByRole("button", { name: "Edit", exact: true }));
    let nested = page.getByRole("dialog").last();
    await expect.element(nested.getByLabelText("Title")).toHaveValue("Review failing CI");
    await userEvent.fill(nested.getByLabelText("Title"), "Updated CI review");
    const evidenceLabel = nested.getByLabelText("Evidence label");
    await userEvent.clear(evidenceLabel);
    await userEvent.type(evidenceLabel, "Updated CI thread");
    await expect.element(evidenceLabel).toHaveValue("Updated CI thread");
    await expect.element(evidenceLabel).toHaveFocus();
    await userEvent.click(nested.getByRole("button", { name: "Save suggestion", exact: true }));
    await vi.waitFor(() =>
      expect(state.updateSuggestion).toHaveBeenCalledWith(expect.anything(), {
        environmentId,
        input: {
          suggestionId,
          title: "Updated CI review",
          summary: "Two checks failed on main.",
          suggestedAction: "Open the failing checks",
          suggestedActionKind: "create_item",
          evidence: [{ kind: "thread", label: "Updated CI thread", threadId: workerThreadId }],
        },
      }),
    );
    await expect.element(suggestionsSection.getByText("Suggestion updated.")).toBeVisible();
    await expect.element(suggestionsSection.getByText("Updated CI review")).toBeVisible();

    const updatedArticle = page.elementLocator(
      suggestionsSection.getByText("Updated CI review").element().closest("article")!,
    );
    await userEvent.click(updatedArticle.getByRole("button", { name: "Convert", exact: true }));
    nested = page.getByRole("dialog").last();
    await userEvent.click(nested.getByRole("button", { name: "Convert to item", exact: true }));
    await vi.waitFor(() =>
      expect(state.convertSuggestion).toHaveBeenCalledWith(expect.anything(), {
        environmentId,
        input: {
          suggestionId,
          target: "item",
          title: "Updated CI review",
          body: "Two checks failed on main.",
          clientRequestId: expect.any(String),
        },
      }),
    );
    await expect.element(home.getByText("Suggestion converted")).toBeVisible();
    await expect.element(home.getByText("Created item: Updated CI review")).toBeVisible();

    await userEvent.click(suggestionsSection.getByRole("button", { name: /^Converted \d+$/ }));
    await expect.element(suggestionsSection.getByText("Converted to item")).toBeVisible();
    await userEvent.click(suggestionsSection.getByRole("button", { name: /^New \d+$/ }));

    const otherArticle = page.elementLocator(
      suggestionsSection.getByText("Follow up later").element().closest("article")!,
    );
    await userEvent.click(otherArticle.getByRole("button", { name: "Dismiss", exact: true }));
    await expect.element(page.getByRole("alertdialog")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Confirm", exact: true }));
    await vi.waitFor(() =>
      expect(state.dismissSuggestion).toHaveBeenCalledWith(expect.anything(), {
        environmentId,
        input: { suggestionId: otherSuggestionId },
      }),
    );
    await expect.element(suggestionsSection.getByText("Suggestion dismissed.")).toBeVisible();
  });

  it("validates new suggestions and converts a suggestion to a thread", async () => {
    setup();
    await using screen = await render(<BotsSettings />);
    await userEvent.click(screen.getByRole("button", { name: "Open home" }));
    const home = page.getByRole("dialog");
    await userEvent.click(home.getByRole("button", { name: "Intelligence", exact: true }));

    const suggestionsSection = page.elementLocator(
      home.getByRole("heading", { name: "Suggestions", exact: true }).element().closest("section")!,
    );
    await userEvent.click(
      suggestionsSection.getByRole("button", { name: "New suggestion", exact: true }),
    );
    const nested = page.getByRole("dialog").last();
    await userEvent.click(nested.getByRole("button", { name: "Create suggestion", exact: true }));
    await expect.element(nested.getByText("Add a title.")).toBeVisible();
    expect(state.createSuggestion).not.toHaveBeenCalled();
    await userEvent.fill(nested.getByLabelText("Title"), "Check flaky tests");
    await userEvent.fill(nested.getByLabelText("Suggested action"), "List flaky tests");
    await userEvent.click(nested.getByRole("button", { name: "Create suggestion", exact: true }));
    await vi.waitFor(() =>
      expect(state.createSuggestion).toHaveBeenCalledWith(expect.anything(), {
        environmentId,
        input: {
          botId,
          title: "Check flaky tests",
          summary: "",
          suggestedAction: "List flaky tests",
          suggestedActionKind: "create_item",
          evidence: [],
          clientRequestId: expect.any(String),
        },
      }),
    );
    await expect.element(suggestionsSection.getByText("Suggestion created.")).toBeVisible();
    await expect.element(suggestionsSection.getByText("Check flaky tests")).toBeVisible();

    const otherArticle = page.elementLocator(
      suggestionsSection.getByText("Follow up later").element().closest("article")!,
    );
    await userEvent.click(otherArticle.getByRole("button", { name: "Convert", exact: true }));
    const convertDialog = page.getByRole("dialog").last();
    await userEvent.click(convertDialog.getByRole("button", { name: "Thread", exact: true }));
    await userEvent.click(
      convertDialog.getByRole("button", { name: "Convert to thread", exact: true }),
    );
    await vi.waitFor(() =>
      expect(state.convertSuggestion).toHaveBeenCalledWith(expect.anything(), {
        environmentId,
        input: {
          suggestionId: otherSuggestionId,
          target: "thread",
          clientRequestId: expect.any(String),
        },
      }),
    );
    await expect.element(home.getByText("Started a new thread.")).toBeVisible();
    await expect.element(home.getByRole("link", { name: "Open thread" })).toBeVisible();
  });

  it("saves memory upkeep settings, applies a proposal, and undoes the last upkeep", async () => {
    setup();
    await using screen = await render(
      <>
        <BotsSettings />
        <ConfirmDialogHost />
      </>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Open home" }));
    const home = page.getByRole("dialog");
    await userEvent.click(home.getByRole("button", { name: "Intelligence", exact: true }));

    const upkeepSection = page.elementLocator(
      home
        .getByRole("heading", { name: "Memory upkeep", exact: true })
        .element()
        .closest("section")!,
    );
    await userEvent.click(upkeepSection.getByRole("switch", { name: "Enable memory upkeep" }));
    await userEvent.click(upkeepSection.getByRole("button", { name: "Save", exact: true }));
    await vi.waitFor(() =>
      expect(state.setUpkeep).toHaveBeenCalledWith(expect.anything(), {
        environmentId,
        input: { botId, enabled: false, frequency: "daily", hour: 3, weekday: 1 },
      }),
    );
    await expect.element(upkeepSection.getByText("Memory upkeep settings saved.")).toBeVisible();
    await expect
      .element(upkeepSection.getByRole("switch", { name: "Enable memory upkeep" }))
      .not.toBeChecked();

    await userEvent.click(upkeepSection.getByRole("button", { name: "Run check", exact: true }));
    await vi.waitFor(() =>
      expect(state.runUpkeep).toHaveBeenCalledWith(expect.anything(), {
        environmentId,
        input: { botId, trigger: "manual" },
      }),
    );
    await expect.element(upkeepSection.getByText("A memory proposal is needed.")).toBeVisible();
    const proposal = upkeepSection.getByRole("textbox", { name: /^Proposed memory\.md/ });
    await expect.element(proposal).toHaveValue("Memory v2");
    await userEvent.fill(proposal, "Updated memory");
    await expect.element(upkeepSection.getByText("Proposal preview")).toBeVisible();

    const applyButton = upkeepSection.getByRole("button", { name: "Apply proposal", exact: true });
    const undoButton = upkeepSection.getByRole("button", {
      name: "Undo last upkeep",
      exact: true,
    });
    const runCheckButton = upkeepSection.getByRole("button", { name: "Run check", exact: true });

    state.applyUpkeep.mockReturnValueOnce(
      Effect.fail(new BotError({ reason: "revision_conflict", botId })),
    );
    await userEvent.click(applyButton);
    await expect.element(page.getByRole("alertdialog")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Confirm", exact: true }));
    await expect
      .element(
        upkeepSection.getByText(
          "memory.md changed since you loaded it. Reload the latest memory before applying again.",
        ),
      )
      .toBeVisible();
    await expect.element(applyButton).toBeDisabled();
    await expect.element(undoButton).toBeDisabled();
    await expect.element(runCheckButton).toBeDisabled();

    state.memory = homeFile("memory", 3, "Memory v3");
    state.memoryRevisions = [revision("memory", 3, "Memory v3", "agent"), ...state.memoryRevisions];
    await userEvent.click(
      upkeepSection.getByRole("button", { name: "Reload memory", exact: true }),
    );
    await expect
      .element(
        upkeepSection.getByText(
          "memory.md changed since you loaded it. Reload the latest memory before applying again.",
        ),
      )
      .not.toBeInTheDocument();
    await expect.element(upkeepSection.getByText("Current memory is revision 3.")).toBeVisible();
    await expect.element(applyButton).toBeEnabled();
    await expect.element(runCheckButton).toBeEnabled();

    await userEvent.click(applyButton);
    await expect.element(page.getByRole("alertdialog")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Confirm", exact: true }));
    await vi.waitFor(() =>
      expect(state.applyUpkeep).toHaveBeenLastCalledWith(expect.anything(), {
        environmentId,
        input: {
          botId,
          content: "Updated memory",
          expectedRevision: 3,
          clientRequestId: expect.any(String),
        },
      }),
    );
    await expect.element(upkeepSection.getByText("Memory updated to revision 4.")).toBeVisible();

    await userEvent.click(undoButton);
    await expect.element(page.getByRole("alertdialog")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Confirm", exact: true }));
    await vi.waitFor(() =>
      expect(state.undoUpkeep).toHaveBeenCalledWith(expect.anything(), {
        environmentId,
        input: { botId, expectedRevision: 4 },
      }),
    );
    await expect
      .element(upkeepSection.getByText("Restored revision 1 as revision 5."))
      .toBeVisible();
  });

  it("edits, creates, and deletes skills and saves tool policy changes", async () => {
    setup();
    await using screen = await render(
      <>
        <BotsSettings />
        <ConfirmDialogHost />
      </>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Open home" }));
    const home = page.getByRole("dialog");
    await userEvent.click(home.getByRole("button", { name: "Skills & tools" }));

    const skillsSection = page.elementLocator(
      home.getByRole("heading", { name: "Skills", exact: true }).element().closest("section")!,
    );
    await expect.element(skillsSection.getByText("Review skill")).toBeVisible();
    await expect.element(skillsSection.getByText("skills/review/SKILL.md")).toBeVisible();
    await expect.element(skillsSection.getByText("Skills revision 1")).toBeVisible();

    await userEvent.click(skillsSection.getByRole("button", { name: "Edit", exact: true }));
    let nested = page.getByRole("dialog").last();
    const content = nested.getByRole("textbox", { name: /^Content\b/ });
    await expect.element(content).toHaveValue("Skill body");
    await userEvent.fill(content, "Updated skill body");
    await userEvent.click(nested.getByRole("button", { name: "Save skill", exact: true }));
    await vi.waitFor(() =>
      expect(state.writeSkill).toHaveBeenCalledWith(expect.anything(), {
        environmentId,
        input: { botId, name: "review", content: "Updated skill body" },
      }),
    );
    await expect.element(skillsSection.getByText("Skill saved.")).toBeVisible();

    await userEvent.click(skillsSection.getByRole("button", { name: "New skill", exact: true }));
    nested = page.getByRole("dialog").last();
    await userEvent.fill(nested.getByLabelText("Name"), "review");
    await userEvent.fill(nested.getByRole("textbox", { name: /^Content\b/ }), "# Duplicate");
    await expect.element(nested.getByText("A skill with this name already exists.")).toBeVisible();
    await expect
      .element(nested.getByRole("button", { name: "Create skill", exact: true }))
      .toBeDisabled();
    expect(state.writeSkill).toHaveBeenCalledTimes(1);
    await userEvent.click(nested.getByRole("button", { name: "Cancel", exact: true }));
    await expect
      .element(page.getByRole("heading", { name: "New skill", exact: true }))
      .not.toBeInTheDocument();

    await userEvent.click(skillsSection.getByRole("button", { name: "New skill", exact: true }));
    nested = page.getByRole("dialog").last();
    await userEvent.fill(nested.getByLabelText("Name"), "triage-helper");
    await userEvent.fill(nested.getByRole("textbox", { name: /^Content\b/ }), "# Helper");
    await userEvent.click(nested.getByRole("button", { name: "Create skill", exact: true }));
    await vi.waitFor(() =>
      expect(state.writeSkill).toHaveBeenLastCalledWith(expect.anything(), {
        environmentId,
        input: { botId, name: "triage-helper", content: "# Helper" },
      }),
    );

    await userEvent.click(skillsSection.getByRole("button", { name: "Delete skill review" }));
    await expect.element(page.getByRole("alertdialog")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Confirm", exact: true }));
    await vi.waitFor(() =>
      expect(state.deleteSkill).toHaveBeenCalledWith(expect.anything(), {
        environmentId,
        input: { botId, name: "review" },
      }),
    );
    await expect.element(skillsSection.getByText("Skill deleted.")).toBeVisible();

    const policySection = page.elementLocator(
      home.getByRole("heading", { name: "Tool policy", exact: true }).element().closest("section")!,
    );
    await expect.element(policySection.getByText("Effective policy")).toBeVisible();
    await userEvent.click(policySection.getByRole("button", { name: "Override", exact: true }));
    const savePolicy = policySection.getByRole("button", { name: "Save policy", exact: true });
    await expect.element(savePolicy).toBeEnabled();
    await userEvent.click(policySection.getByRole("button", { name: "Reset", exact: true }));
    await expect.element(savePolicy).toBeDisabled();

    await userEvent.click(policySection.getByRole("button", { name: "Override", exact: true }));
    await userEvent.click(policySection.getByRole("switch", { name: "Read-only tool policy" }));
    await userEvent.click(policySection.getByRole("checkbox", { name: "Messaging" }));
    await userEvent.click(savePolicy);
    await vi.waitFor(() =>
      expect(state.setToolPolicy).toHaveBeenCalledWith(expect.anything(), {
        environmentId,
        input: {
          botId,
          policy: { mode: "override", readOnly: true, deniedCapabilities: ["messaging"] },
        },
      }),
    );
    await expect.element(policySection.getByText("Tool policy saved.")).toBeVisible();
    await expect.element(savePolicy).toBeDisabled();
  });

  it("blocks creating a skill while the skill list is unavailable", async () => {
    setup();
    state.skillsLoading = true;
    await using screen = await render(<BotsSettings />);
    await userEvent.click(screen.getByRole("button", { name: "Open home" }));
    const home = page.getByRole("dialog");
    await userEvent.click(home.getByRole("button", { name: "Skills & tools" }));

    await expect.element(home.getByRole("heading", { name: "Skills", exact: true })).toBeVisible();
    const newSkill = home.getByRole("button", { name: "New skill", exact: true });
    await expect.element(home.getByText("Loading skills…")).toBeVisible();
    await expect.element(newSkill).toBeDisabled();

    state.skillsLoading = false;
    state.skillsError = "Skills are unavailable.";
    state.refresh();
    await expect.element(home.getByText("Skills are unavailable.")).toBeVisible();
    await expect.element(newSkill).toBeDisabled();

    state.skillsError = null;
    state.refresh();
    await expect.element(newSkill).toBeEnabled();
    await expect.element(home.getByText("Review skill")).toBeVisible();

    await userEvent.click(newSkill);
    const nested = page.getByRole("dialog").last();
    await userEvent.fill(nested.getByLabelText("Name"), "review");
    await userEvent.fill(nested.getByRole("textbox", { name: /^Content\b/ }), "# Duplicate");
    await expect.element(nested.getByText("A skill with this name already exists.")).toBeVisible();
    const createSkill = nested.getByRole("button", { name: "Create skill", exact: true });
    await expect.element(createSkill).toBeDisabled();

    state.skillsError = "Skills are unavailable.";
    state.refresh();
    await expect.element(nested.getByText("Skills are unavailable.")).toBeVisible();
    await expect.element(createSkill).toBeDisabled();
    expect(state.writeSkill).not.toHaveBeenCalled();

    state.skillsError = null;
    state.refresh();
    await userEvent.fill(nested.getByLabelText("Name"), "fresh-skill");
    await expect.element(createSkill).toBeEnabled();
    await userEvent.click(createSkill);
    await vi.waitFor(() =>
      expect(state.writeSkill).toHaveBeenCalledWith(expect.anything(), {
        environmentId,
        input: { botId, name: "fresh-skill", content: "# Duplicate" },
      }),
    );
    await expect
      .element(page.getByRole("heading", { name: "New skill", exact: true }))
      .not.toBeInTheDocument();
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
});

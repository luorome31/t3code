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
  RuntimeRequestId,
  ThreadId,
  type Bot,
  type BotHandoff,
  type BotHomeFile,
  type BotHomeFileRevision,
  type BotItem,
  type BotItemReplyRecord,
  type BotLookAroundView,
  type BotSendResult,
  type BotSkillSummary,
  type BotSuggestion,
  type BotSuggestionConvertInput,
  type BotSuggestionCreateInput,
  type BotSuggestionDismissInput,
  type BotSuggestionUpdateInput,
  type BotThreadAssociation,
  type BotToolPolicyResult,
  type BotUpkeepView,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { BOT_RIGHT_PANEL_DEFAULT_WIDTH_PX, useBotRightPanelStore } from "../../botRightPanelStore";
import type { BotHomeSearch } from "../../botRoutes";
import { ConfirmDialogHost } from "../ConfirmDialogHost";
import { SidebarProvider } from "../ui/sidebar";
import { BotHomePage } from "./BotHomePage";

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
  revisionNumber: number,
  content: string,
  updatedAt = "2026-09-17T01:00:00.000Z",
): BotHomeFile {
  return {
    botId,
    kind,
    content,
    revision: revisionNumber,
    contentHash: `hash-${revisionNumber}`,
    updatedAt,
  };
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

const state = vi.hoisted(() => ({
  environmentId: "laptop",
  botId: "triage",
  routeSearch: {} as BotHomeSearch,
  bots: [] as Bot[],
  threads: [] as BotThreadAssociation[],
  items: [] as BotItem[],
  replies: [] as BotItemReplyRecord[],
  handoffs: [] as BotHandoff[],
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
  botsEnabled: true,
  refresh: vi.fn(),
  write: vi.fn(),
  send: vi.fn(),
  switchAgent: vi.fn(),
  rotateHomeSession: vi.fn(),
  upsert: vi.fn(),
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
  writeSkill: vi.fn(),
  deleteSkill: vi.fn(),
  setToolPolicy: vi.fn(),
  replyItem: vi.fn(),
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

function setup(initialSearch: BotHomeSearch = {}) {
  useBotRightPanelStore.setState({
    open: true,
    widthPx: BOT_RIGHT_PANEL_DEFAULT_WIDTH_PX,
    byBotKey: {},
  });
  state.environmentId = environmentId;
  state.botId = botId;
  state.routeSearch = initialSearch;
  state.bots = [bot];
  state.threads = [...associations];
  state.items = [];
  state.replies = [];
  state.handoffs = [];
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
  state.botsEnabled = true;
  state.queryVersion = 0;
  state.queryListeners.clear();
  state.refresh.mockReset().mockImplementation(() => {
    notifyQueryChange();
  });
  state.write.mockReset().mockReturnValue(Effect.succeed(state.soul));
  state.send.mockReset().mockReturnValue(Effect.succeed(sendResult));
  state.switchAgent.mockReset().mockReturnValue(Effect.succeed({ bot }));
  state.rotateHomeSession.mockReset().mockReturnValue(
    Effect.succeed({
      bot: { ...bot, homeThreadId: null },
      previousHomeThreadId: homeThreadId,
      memoryUpkeepTriggered: true,
    }),
  );
  state.upsert.mockReset().mockReturnValue(Effect.succeed({ bot }));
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
      state.upkeep = {
        ...state.upkeep,
        status: {
          ...state.upkeep.status,
          lastAppliedRevision: revisionNumber,
        },
      };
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
  state.replyItem.mockReset().mockImplementation(
    (
      _context: unknown,
      payload: {
        readonly input: {
          readonly itemId: BotItemId;
          readonly text?: string;
        };
      },
    ) => {
      const reply: BotItemReplyRecord = {
        id: `reply-${state.replies.length + 1}`,
        itemId: payload.input.itemId,
        botId,
        text: payload.input.text ?? "",
        createdAt: "2026-09-17T05:30:00.000Z",
      };
      state.replies = [...state.replies, reply];
      notifyQueryChange();
      return Effect.succeed({ item: state.items[0], reply });
    },
  );
  permissions.clear();
  permissions.set(environmentId, Atom.make(true));
}

function environment() {
  const currentEnvironmentId = EnvironmentId.make(state.environmentId);
  return {
    environmentId: currentEnvironmentId,
    label: "Laptop",
    connection: { phase: "connected" },
    serverConfig: {
      environment: { platform: "linux", capabilities: { scheduledTaskPrecheck: true } },
    },
  };
}

vi.mock("@tanstack/react-router", async (original) => {
  const actual = await original<typeof import("@tanstack/react-router")>();
  const { createElement, useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    state.queryListeners.add(listener);
    return () => {
      state.queryListeners.delete(listener);
    };
  };
  const getSnapshot = () => state.queryVersion;
  return {
    ...actual,
    useParams: (() => {
      useSyncExternalStore(subscribe, getSnapshot);
      return { environmentId: state.environmentId, botId: state.botId };
    }) as never,
    useSearch: (() => {
      useSyncExternalStore(subscribe, getSnapshot);
      return state.routeSearch;
    }) as never,
    useNavigate: (() => (options: { search?: BotHomeSearch }) => {
      state.routeSearch = options.search ?? {};
      notifyQueryChange();
      return Promise.resolve();
    }) as never,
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

vi.mock(import("../ChatView"), () => ({
  default: ({ threadId }: { readonly threadId: string }) => (
    <div data-testid="bot-home-chat-view">ChatView:{threadId}</div>
  ),
}));

vi.mock(import("../../state/session"), async (original) => ({
  ...(await original()),
  readEnvironmentScope: () => true,
  useEnvironmentScope: () => true,
}));

vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  const { Atom: ReactivityAtom } = await import("effect/reactivity");
  const keybindingsAtom = ReactivityAtom.make([] as never);
  const marker = (kind: string) => (target: unknown) => ({
    __marker: kind,
    ...(target as object),
  });
  const perm = (id: string | null) => permissions.get(id ?? "") ?? ReactivityAtom.make(false);
  return {
    ...actual,
    primaryServerKeybindingsAtom: keybindingsAtom as never,
    serverEnvironment: {
      ...actual.serverEnvironment,
      providersValueAtom: (() => providersAtom) as never,
      botsLive: marker("botsLive") as never,
      botGet: marker("botGet") as never,
      botItemsLive: marker("botItemsLive") as never,
      botRunsLive: marker("botRunsLive") as never,
      botHomeFile: marker("botHomeFile") as never,
      botHomeFileRevisions: marker("botHomeFileRevisions") as never,
      botsLookAroundGet: marker("botsLookAroundGet") as never,
      botsUpkeepGet: marker("botsUpkeepGet") as never,
      botsSuggestionsSubscribe: marker("botsSuggestionsSubscribe") as never,
      botsSkillsList: marker("botsSkillsList") as never,
      botsSkillRead: marker("botsSkillRead") as never,
      botsToolPolicyGet: marker("botsToolPolicyGet") as never,
      scheduledTasksLive: marker("scheduledTasksLive") as never,
      upsertBot: {
        ...actual.serverEnvironment.upsertBot,
        permissionAtom: perm,
        run: state.upsert,
      },
      switchBotAgent: {
        ...actual.serverEnvironment.switchBotAgent,
        permissionAtom: perm,
        run: state.switchAgent,
      },
      rotateBotHomeSession: {
        ...actual.serverEnvironment.rotateBotHomeSession,
        permissionAtom: perm,
        run: state.rotateHomeSession,
      },
      writeBotHomeFile: {
        ...actual.serverEnvironment.writeBotHomeFile,
        permissionAtom: perm,
        run: state.write,
      },
      sendBotMessage: {
        ...actual.serverEnvironment.sendBotMessage,
        permissionAtom: perm,
        run: state.send,
      },
      upsertBotItem: {
        ...actual.serverEnvironment.upsertBotItem,
        permissionAtom: perm,
      },
      deleteBotItem: {
        ...actual.serverEnvironment.deleteBotItem,
        permissionAtom: perm,
      },
      handoffBotItem: {
        ...actual.serverEnvironment.handoffBotItem,
        permissionAtom: perm,
      },
      replyToBotItem: {
        ...actual.serverEnvironment.replyToBotItem,
        permissionAtom: perm,
        run: state.replyItem,
      },
      setScheduledTaskEnabled: {
        ...actual.serverEnvironment.setScheduledTaskEnabled,
        permissionAtom: perm,
      },
      runScheduledTaskNow: {
        ...actual.serverEnvironment.runScheduledTaskNow,
        permissionAtom: perm,
      },
      deleteScheduledTask: {
        ...actual.serverEnvironment.deleteScheduledTask,
        permissionAtom: perm,
      },
      upsertScheduledTask: {
        ...actual.serverEnvironment.upsertScheduledTask,
        permissionAtom: perm,
      },
      botsLookAroundSet: {
        ...actual.serverEnvironment.botsLookAroundSet,
        permissionAtom: perm,
        run: state.setLookAround,
      },
      botsLookAroundRun: {
        ...actual.serverEnvironment.botsLookAroundRun,
        permissionAtom: perm,
        run: state.runLookAround,
      },
      botsSuggestionCreate: {
        ...actual.serverEnvironment.botsSuggestionCreate,
        permissionAtom: perm,
        run: state.createSuggestion,
      },
      botsSuggestionUpdate: {
        ...actual.serverEnvironment.botsSuggestionUpdate,
        permissionAtom: perm,
        run: state.updateSuggestion,
      },
      botsSuggestionDismiss: {
        ...actual.serverEnvironment.botsSuggestionDismiss,
        permissionAtom: perm,
        run: state.dismissSuggestion,
      },
      botsSuggestionConvert: {
        ...actual.serverEnvironment.botsSuggestionConvert,
        permissionAtom: perm,
        run: state.convertSuggestion,
      },
      botsUpkeepSet: {
        ...actual.serverEnvironment.botsUpkeepSet,
        permissionAtom: perm,
        run: state.setUpkeep,
      },
      botsUpkeepRun: {
        ...actual.serverEnvironment.botsUpkeepRun,
        permissionAtom: perm,
        run: state.runUpkeep,
      },
      botsUpkeepApply: {
        ...actual.serverEnvironment.botsUpkeepApply,
        permissionAtom: perm,
        run: state.applyUpkeep,
      },
      botsUpkeepUndo: {
        ...actual.serverEnvironment.botsUpkeepUndo,
        permissionAtom: perm,
        run: state.undoUpkeep,
      },
      botsSkillWrite: {
        ...actual.serverEnvironment.botsSkillWrite,
        permissionAtom: perm,
        run: state.writeSkill,
      },
      botsSkillDelete: {
        ...actual.serverEnvironment.botsSkillDelete,
        permissionAtom: perm,
        run: state.deleteSkill,
      },
      botsToolPolicySet: {
        ...actual.serverEnvironment.botsToolPolicySet,
        permissionAtom: perm,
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
        input?: {
          readonly kind?: string;
          readonly name?: string;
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
        case "botItemsLive":
          return {
            data: { items: state.items, replies: state.replies, handoffs: state.handoffs },
            error: null,
            isPending: false,
            refresh,
          };
        case "botRunsLive":
          return { data: { runs: [] }, error: null, isPending: false, refresh };
        case "scheduledTasksLive":
          return { data: { tasks: [], timeZone: "UTC" }, error: null, isPending: false, refresh };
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
            return { data: null, error: state.skillsError, isPending: false, refresh };
          }
          if (state.skillsLoading) {
            return { data: null, error: null, isPending: true, refresh };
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
        default:
          return empty;
      }
    }) as never,
  };
});

vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  useEnvironment: (() => environment()) as never,
  useEnvironments: (() => ({ environments: [environment()] })) as never,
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
  useQuietThreadShells: (() =>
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
  useQuietThreadShell: (() => null) as never,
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
}));

async function renderBotHomePage() {
  await page.viewport(1280, 900);
  return render(
    <SidebarProvider defaultOpen>
      <BotHomePage />
      <ConfirmDialogHost />
    </SidebarProvider>,
  );
}

describe("BotHomePage", () => {
  it("keeps center chat mounted alongside the right panel, lists threads in Chats, and starts the first home chat message", async () => {
    setup();
    await using screen = await renderBotHomePage();

    await expect.element(screen.getByRole("heading", { name: "Triage", level: 1 })).toBeVisible();
    await expect.element(screen.getByText("Watch issues")).toBeVisible();
    await expect.element(screen.getByText("First conversation")).toBeVisible();
    await expect.element(screen.getByTestId("bot-right-panel")).toBeVisible();

    await userEvent.click(screen.getByRole("tab", { name: "Chats", exact: true }));
    await expect
      .element(screen.getByRole("heading", { name: "Home chat", exact: true }))
      .toBeVisible();
    await expect.element(screen.getByRole("link", { name: "Worker chat" })).toBeVisible();
    await expect.element(screen.getByRole("link", { name: /^Nightly check/ })).toBeVisible();
    await expect.element(screen.getByText("Scheduled")).toBeVisible();

    const editor = screen.getByRole("textbox", { name: "Message Triage" });
    await userEvent.click(editor);
    await userEvent.type(editor, "Hello bot");
    await userEvent.click(screen.getByRole("button", { name: "Start chat", exact: true }));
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
    await expect
      .element(screen.getByTestId("bot-home-chat-view"))
      .toHaveTextContent(`ChatView:${homeThreadId}`);
    expect(state.refresh).toHaveBeenCalled();
  });

  it("switches between Home, Automations, Chats, and Files tabs in the right panel", async () => {
    setup();
    await using screen = await renderBotHomePage();

    await expect
      .element(screen.getByRole("heading", { name: "Suggestions", exact: true }))
      .toBeVisible();

    await userEvent.click(screen.getByRole("tab", { name: "Files", exact: true }));
    await expect.element(screen.getByText("Soul v2")).toBeVisible();

    await userEvent.click(screen.getByRole("tab", { name: "Automations", exact: true }));
    await expect
      .element(screen.getByRole("heading", { name: "Look around", exact: true }))
      .toBeVisible();
    await expect.element(screen.getByText("Soul v2")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("tab", { name: "Home", exact: true }));
    await expect
      .element(screen.getByRole("heading", { name: "Suggestions", exact: true }))
      .toBeVisible();
  });

  it("opens Level-2 item detail from Home or dispatch strip and submits a reply in place", async () => {
    setup();
    state.bots = [{ ...bot, homeThreadId }];
    const needsYouItem: BotItem = {
      id: BotItemId.make("item-needs-you"),
      botId,
      title: "Confirm migration plan",
      body: "Needs sign-off before running.",
      status: "needs_you",
      waitingReason: "Should we run the backfill now?",
      workerThreadId,
      suggestedReplies: ["Run it now"],
      assignee: "user",
      createdAt: "2026-09-17T04:00:00.000Z",
      updatedAt: "2026-09-17T04:10:00.000Z",
    };
    state.items = [needsYouItem];
    await using screen = await renderBotHomePage();

    expect(screen.getByTestId("bot-chat-dispatch-strip").query()).toBeNull();
    await expect.element(screen.getByTestId("bot-home-chat-view")).toBeVisible();

    const panel = screen.getByTestId("bot-right-panel");
    await userEvent.click(panel.getByRole("button", { name: /Confirm migration plan/ }));

    const drawer = screen.getByTestId("bot-item-detail-drawer");
    await expect.element(drawer).toBeVisible();
    await expect.element(drawer.getByText("Activity & decisions")).toBeVisible();
    await expect.element(drawer.getByText("Needs sign-off before running.")).toBeVisible();

    const replyInput = drawer.getByRole("textbox", { name: "Reply to item" });
    await userEvent.fill(replyInput, "Proceed with backfill");
    await userEvent.click(drawer.getByRole("button", { name: "Send", exact: true }));

    await vi.waitFor(() =>
      expect(state.replyItem).toHaveBeenCalledWith(expect.anything(), {
        environmentId,
        input: {
          itemId: needsYouItem.id,
          text: "Proceed with backfill",
          clientRequestId: expect.any(String),
        },
      }),
    );
    await expect.element(drawer.getByText("Proceed with backfill")).toBeVisible();

    await userEvent.click(drawer.getByRole("button", { name: "Home · Triage" }));
    await expect.element(screen.getByTestId("bot-item-detail-drawer")).not.toBeInTheDocument();

    // Toggling the panel closed hides the right panel and reveals the compact dispatch strip
    const toggle = screen.getByRole("button", { name: "Toggle bot panel" });
    await userEvent.click(toggle);
    await expect.element(screen.getByTestId("bot-right-panel")).not.toBeInTheDocument();
    await expect.element(toggle).toHaveTextContent("1");
    const strip = screen.getByTestId("bot-chat-dispatch-strip");
    await expect.element(strip).toBeVisible();
    await expect.element(screen.getByTestId("bot-home-chat-view")).toBeVisible();

    // Clicking View in panel reopens the right panel straight to the needs_you item detail drawer
    await userEvent.click(strip.getByRole("button", { name: "View in panel" }));
    await expect.element(screen.getByTestId("bot-item-detail-drawer")).toBeVisible();
    expect(screen.getByTestId("bot-chat-dispatch-strip").query()).toBeNull();
  });

  it("saves home files with the loaded revision, surfaces conflicts, and restores revisions", async () => {
    setup({ view: "files" });
    await using screen = await renderBotHomePage();

    await expect.element(screen.getByText("Soul v2")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Edit", exact: true }));

    const soul = screen.getByRole("textbox", { name: /^Soul \(soul\.md\)/ });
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
        screen
          .getByRole("alert")
          .getByText(
            "Soul (soul.md) changed since you loaded it. Reload the latest version before saving.",
          ),
      )
      .toBeVisible();
    const reload = screen.getByRole("button", { name: "Reload latest version" });
    await expect.element(reload).toBeVisible();
    await userEvent.click(reload);
    await vi.waitFor(() => expect(state.refresh).toHaveBeenCalled());
    await expect.element(soulSection.getByText("Revision history")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "History", exact: true }));
    const panel = screen.getByTestId("bot-right-panel");
    await expect.element(panel.getByText("Revision 1", { exact: true })).toBeVisible();
    await expect
      .element(screen.getByRole("textbox", { name: /^Soul \(soul\.md\)/ }))
      .not.toBeInTheDocument();
    await userEvent.click(panel.getByRole("button", { name: "Restore" }).nth(1));
    await vi.waitFor(() =>
      expect(state.write).toHaveBeenLastCalledWith(expect.anything(), {
        environmentId,
        input: { botId, kind: "soul", content: "Soul v1", expectedRevision: 2 },
      }),
    );
  });

  it("keeps home chat and file editors read-only when the caller cannot operate", async () => {
    setup();
    state.environmentId = "laptop-readonly";
    permissions.set(EnvironmentId.make(state.environmentId), Atom.make(false));
    await using screen = await renderBotHomePage();

    await expect
      .element(screen.getByRole("button", { name: "Start chat", exact: true }))
      .toBeDisabled();

    await userEvent.click(screen.getByRole("tab", { name: "Files", exact: true }));
    await userEvent.click(screen.getByRole("button", { name: "Edit", exact: true }));
    const soul = screen.getByRole("textbox", { name: /^Soul \(soul\.md\)/ });
    await expect.element(soul).toHaveAttribute("readonly");
    const soulSection = page.elementLocator(soul.element().closest("section")!);
    await expect
      .element(soulSection.getByRole("button", { name: "Save", exact: true }))
      .toBeDisabled();
  });

  it("runs look around, manages suggestions, and saves look around settings", async () => {
    setup({ tab: "automations" });
    await using screen = await renderBotHomePage();

    const lookAroundSection = page.elementLocator(
      screen
        .getByRole("heading", { name: "Look around", exact: true })
        .element()
        .closest("section")!,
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

    await userEvent.click(screen.getByRole("tab", { name: "Home", exact: true }));
    const panel = screen.getByTestId("bot-right-panel");
    await expect.element(panel.getByText("Review failing CI")).toBeVisible();
    await expect.element(panel.getByText("Dismissed idea")).not.toBeInTheDocument();

    await userEvent.click(panel.getByRole("button", { name: /^Dismissed \d+$/ }));
    await expect.element(panel.getByText("Dismissed idea")).toBeVisible();
    await userEvent.click(panel.getByRole("button", { name: /^New \d+$/ }));

    const suggestionArticle = page.elementLocator(
      panel.getByText("Review failing CI").element().closest("article")!,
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
    await expect.element(panel.getByText("Suggestion updated.")).toBeVisible();
    await expect.element(panel.getByText("Updated CI review")).toBeVisible();

    const updatedArticle = page.elementLocator(
      panel.getByText("Updated CI review").element().closest("article")!,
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
    await expect.element(screen.getByText("Suggestion converted")).toBeVisible();
    await expect.element(screen.getByText("Created item: Updated CI review")).toBeVisible();

    await userEvent.click(panel.getByRole("button", { name: /^Converted \d+$/ }));
    await expect.element(panel.getByText("Converted to item")).toBeVisible();
    await userEvent.click(panel.getByRole("button", { name: /^New \d+$/ }));

    const otherArticle = page.elementLocator(
      panel.getByText("Follow up later").element().closest("article")!,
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
    await expect.element(panel.getByText("Suggestion dismissed.")).toBeVisible();
  });

  it("validates new suggestions and converts a suggestion to a thread", async () => {
    setup();
    await using screen = await renderBotHomePage();

    const panel = screen.getByTestId("bot-right-panel");
    await userEvent.click(panel.getByRole("button", { name: "New suggestion", exact: true }));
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
    await expect.element(panel.getByText("Suggestion created.")).toBeVisible();
    await expect.element(panel.getByText("Check flaky tests")).toBeVisible();

    const otherArticle = page.elementLocator(
      panel.getByText("Follow up later").element().closest("article")!,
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
    await expect.element(screen.getByText("Started a new thread.")).toBeVisible();
    await expect.element(screen.getByRole("link", { name: "Open thread" })).toBeVisible();
  });

  it("saves memory upkeep settings, applies a proposal, and undoes the last upkeep", async () => {
    setup({ tab: "automations" });
    await using screen = await renderBotHomePage();

    const upkeepSection = page.elementLocator(
      screen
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
    setup({ view: "config" });
    await using screen = await renderBotHomePage();

    const skillsSection = page.elementLocator(
      screen.getByRole("heading", { name: "Skills", exact: true }).element().closest("section")!,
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
      screen
        .getByRole("heading", { name: "Tool policy", exact: true })
        .element()
        .closest("section")!,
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
    setup({ view: "config" });
    state.skillsLoading = true;
    await using screen = await renderBotHomePage();

    const panel = screen.getByTestId("bot-right-panel");
    await expect.element(panel.getByRole("heading", { name: "Skills", exact: true })).toBeVisible();
    const newSkill = panel.getByRole("button", { name: "New skill", exact: true }).last();
    await expect.element(panel.getByText("Loading skills…")).toBeVisible();
    await expect.element(newSkill).toBeDisabled();

    state.skillsLoading = false;
    state.skillsError = "Skills are unavailable.";
    state.refresh();
    await expect.element(panel.getByText("Skills are unavailable.")).toBeVisible();
    await expect.element(newSkill).toBeDisabled();

    state.skillsError = null;
    state.refresh();
    await expect.element(newSkill).toBeEnabled();
    await expect.element(panel.getByText("Review skill")).toBeVisible();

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

  it("renders Decisions & memory log entries in the Files view", async () => {
    setup({ tab: "files", file: "decisions-log" });
    state.items = [
      {
        id: BotItemId.make("item-approve"),
        botId,
        title: "Deploy release candidate",
        body: "Ready to ship?",
        status: "done",
        requestPrompt: "Approve production deploy?",
        workerThreadId,
        suggestedReplies: [],
        assignee: "bot",
        createdAt: "2026-09-17T04:00:00.000Z",
        updatedAt: "2026-09-17T04:10:00.000Z",
      },
    ];
    state.replies = [
      {
        id: "reply-1",
        itemId: BotItemId.make("item-approve"),
        botId,
        text: "Approved for prod",
        createdAt: "2026-09-17T04:15:00.000Z",
      },
    ];
    await using screen = await renderBotHomePage();

    const timeline = screen.getByTestId("bot-decision-timeline");
    await expect.element(timeline.getByText("Decisions & memory log")).toBeVisible();
    await expect.element(timeline.getByText("Deploy release candidate")).toBeVisible();
    await expect.element(timeline.getByText("Approved for prod")).toBeVisible();
    await expect.element(timeline.getByText("MEMORY.md · Revision #2")).toBeVisible();

    await userEvent.click(timeline.getByRole("button", { name: "Decisions", exact: true }));
    await expect.element(timeline.getByText("Approved for prod")).toBeVisible();
    await expect.element(timeline.getByText("MEMORY.md · Revision #2")).not.toBeInTheDocument();
  });

  it("renders SOUL.md, MEMORY.md, and skills as Markdown with a raw source toggle", async () => {
    setup({ tab: "files", file: "SOUL.md" });
    state.soul = homeFile(
      "soul",
      2,
      "# Code Reviewer\n\n- Keep replies short\n- Use `bot_skill_read`",
    );
    state.memory = homeFile("memory", 1, "# Memory\n\n- 2026-12-01 Main branch is `main`.");
    state.skillContents.review =
      "---\nname: review\ndescription: Review skill\n---\n\n# Review checklist\n\n- Read the diff";
    await using screen = await renderBotHomePage();

    const panel = screen.getByTestId("bot-right-panel");
    await expect.element(panel.getByRole("heading", { name: "Code Reviewer" })).toBeVisible();
    await expect.element(panel.getByText("Keep replies short")).toBeVisible();
    await expect.element(panel.getByText("bot_skill_read")).toBeVisible();

    await userEvent.click(panel.getByRole("button", { name: "Show markdown source" }));
    await expect
      .element(panel.getByRole("heading", { name: "Code Reviewer" }))
      .not.toBeInTheDocument();
    await expect.element(panel.getByText(/# Code Reviewer/)).toBeVisible();
    await userEvent.click(panel.getByRole("button", { name: "Show rendered markdown" }));
    await expect.element(panel.getByRole("heading", { name: "Code Reviewer" })).toBeVisible();

    await userEvent.click(panel.getByRole("button", { name: /MEMORY\.md/ }));
    await expect.element(panel.getByRole("heading", { name: "Memory" })).toBeVisible();

    await userEvent.click(panel.getByRole("button", { name: "review", exact: true }));
    await expect.element(panel.getByRole("heading", { name: "Review checklist" })).toBeVisible();
    await expect.element(panel.getByText(/name: review/)).not.toBeInTheDocument();

    await userEvent.click(panel.getByRole("button", { name: "Show markdown source" }));
    await expect.element(panel.getByText(/name: review/)).toBeVisible();
  });

  it("shows the active dispatch strip above ChatView when work is active", async () => {
    setup({ view: "chat" });
    state.bots = [{ ...bot, homeThreadId }];
    state.items = [
      {
        id: BotItemId.make("item-needs-you"),
        botId,
        title: "Confirm migration plan",
        body: "Needs sign-off.",
        status: "needs_you",
        workerThreadId,
        suggestedReplies: [],
        assignee: "user",
        createdAt: "2026-09-17T04:00:00.000Z",
        updatedAt: "2026-09-17T04:10:00.000Z",
      },
      {
        id: BotItemId.make("item-running"),
        botId,
        title: "Run integration suite",
        body: "Executing tests.",
        status: "in_progress",
        workerThreadId,
        suggestedReplies: [],
        assignee: "bot",
        createdAt: "2026-09-17T04:01:00.000Z",
        updatedAt: "2026-09-17T04:11:00.000Z",
      },
    ];
    await using screen = await renderBotHomePage();

    // Hidden while the right panel Home tab is already visible next to ChatView.
    expect(screen.getByTestId("bot-chat-dispatch-strip").query()).toBeNull();

    // Collapsing the right panel reveals the compact single-line summary strip.
    await userEvent.click(screen.getByRole("button", { name: "Toggle bot panel" }));
    const strip = screen.getByTestId("bot-chat-dispatch-strip");
    await expect.element(strip).toBeVisible();
    await expect.element(strip.getByText("1 needs you")).toBeVisible();
    await expect.element(strip.getByText("1 in progress")).toBeVisible();
    await expect.element(strip.getByText("Confirm migration plan")).toBeVisible();
    await expect.element(strip.getByRole("button", { name: "View in panel" })).toBeVisible();
    await expect.element(screen.getByTestId("bot-home-chat-view")).toBeVisible();
  });

  it("consumes and clears one-shot ?itemId= search params so closing and re-opening the same item works", async () => {
    const itemId = BotItemId.make("item-deeplink");
    setup({ itemId });
    state.items = [
      {
        id: itemId,
        botId,
        title: "Review deep-linked item",
        body: "Needs a quick look.",
        status: "needs_you",
        suggestedReplies: [],
        assignee: "user",
        createdAt: "2026-09-17T04:00:00.000Z",
        updatedAt: "2026-09-17T04:10:00.000Z",
      },
    ];
    await using screen = await renderBotHomePage();

    // Deep link opens the item detail drawer and strips ?itemId= from the URL search params
    await expect.element(screen.getByTestId("bot-item-detail-drawer")).toBeVisible();
    await vi.waitFor(() => expect(state.routeSearch).toEqual({}));

    // Closing the drawer returns to the Home list
    await userEvent.click(screen.getByRole("button", { name: /Home · Triage/ }));
    await expect.element(screen.getByTestId("bot-item-detail-drawer")).not.toBeInTheDocument();

    // Re-navigating to the same ?itemId= re-opens the drawer and clears the URL again
    state.routeSearch = { itemId };
    notifyQueryChange();
    await expect.element(screen.getByTestId("bot-item-detail-drawer")).toBeVisible();
    await vi.waitFor(() => expect(state.routeSearch).toEqual({}));
  });

  it("keeps replyDraft on failed reply and hides duplicate reply form on stale runtime requests", async () => {
    const itemId = BotItemId.make("item-reply-guard");
    setup({ itemId });
    state.items = [
      {
        id: itemId,
        botId,
        title: "Confirm deployment",
        body: "Waiting for your reply.",
        status: "needs_you",
        suggestedReplies: [],
        assignee: "user",
        createdAt: "2026-09-17T04:00:00.000Z",
        updatedAt: "2026-09-17T04:10:00.000Z",
      },
    ];
    state.replyItem.mockReturnValueOnce(
      Effect.fail(new BotError({ reason: "revision_conflict", botId })),
    );
    await using screen = await renderBotHomePage();

    const drawer = screen.getByTestId("bot-item-detail-drawer");
    const footer = drawer.getByTestId("bot-item-detail-footer");
    const replyInput = footer.getByLabelText("Reply to item");
    await userEvent.fill(replyInput, "Hold off until Friday");
    await userEvent.click(footer.getByRole("button", { name: "Send", exact: true }));
    await expect.element(footer.getByRole("alert")).toBeVisible();
    await expect.element(replyInput).toHaveValue("Hold off until Friday");

    // Stale runtime request renders interactive controls inside the pinned footer with no duplicate reply form
    state.items = [
      {
        ...state.items[0]!,
        requestKind: "approval",
        requestPrompt: "Run database migration?",
        runtimeRequestId: RuntimeRequestId.make("req-stale-1"),
        requestState: "stale",
        workerThreadId,
      },
    ];
    notifyQueryChange();
    await expect.element(footer.getByPlaceholder("Optional note or reply…")).toBeVisible();
    await expect
      .element(footer.getByPlaceholder("Reply in your own words…"))
      .not.toBeInTheDocument();

    // Open/in-progress items allow freeform follow-up with contextual placeholder
    state.items = [
      {
        id: itemId,
        botId,
        title: "Confirm deployment",
        body: "Working on rollout.",
        status: "in_progress",
        suggestedReplies: [],
        assignee: "bot",
        createdAt: "2026-09-17T04:00:00.000Z",
        updatedAt: "2026-09-17T04:10:00.000Z",
      },
    ];
    notifyQueryChange();
    await expect.element(footer.getByPlaceholder("Send a follow-up to this item…")).toBeVisible();
  });

  it("shows skill list query errors instead of reporting a deleted skill", async () => {
    setup({ tab: "files", file: "skill:review" });
    state.skillsError = "Temporary RPC failure";
    await using screen = await renderBotHomePage();

    const panel = screen.getByTestId("bot-right-panel");
    await expect.element(panel.getByRole("alert")).toHaveTextContent("Temporary RPC failure");
    await expect
      .element(panel.getByText("This skill is no longer available."))
      .not.toBeInTheDocument();
  });

  it("renders a deterministic SVG mascot when avatar is unset and saves a picked character via upsertBot", async () => {
    setup();
    await using screen = await renderBotHomePage();

    const changeAvatarButton = screen.getByRole("button", { name: "Change avatar", exact: true });
    await expect.element(changeAvatarButton).toBeVisible();
    const avatarSvg = changeAvatarButton.element().querySelector('svg[viewBox="0 0 64 64"]');
    expect(avatarSvg).not.toBeNull();

    await userEvent.click(changeAvatarButton);
    await expect
      .element(page.getByRole("heading", { name: "Choose avatar", exact: true }))
      .toBeVisible();

    // Default theme profile is GBA Trainers; verify Steven renders and can be selected, then switch to Vector Mascots.
    await expect
      .element(page.getByRole("button", { name: "GBA Trainers", exact: true }))
      .toHaveAttribute("aria-pressed", "true");
    await expect.element(page.getByRole("button", { name: "Steven", exact: true })).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Vector Mascots", exact: true }));
    await userEvent.click(page.getByRole("button", { name: "Owl Scout", exact: true }));
    await userEvent.click(page.getByRole("button", { name: "Glasses", exact: true }));
    await userEvent.click(page.getByRole("button", { name: "Save avatar", exact: true }));

    await vi.waitFor(() => {
      expect(state.upsert).toHaveBeenCalledTimes(1);
    });
    expect(state.upsert).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        environmentId: state.environmentId,
        input: expect.objectContaining({
          id: botId,
          avatar: expect.stringMatching(/^mascot:owl-scout:[a-z]+:glasses$/),
        }),
      }),
    );
  });

  it("rotates the Home Chat session via the New session menu", async () => {
    setup();
    state.bots = [{ ...bot, homeThreadId }];
    await using screen = await renderBotHomePage();

    const newSessionButton = screen.getByRole("button", {
      name: "Start fresh Home session",
      exact: true,
    });
    await expect.element(newSessionButton).toBeVisible();
    await userEvent.click(newSessionButton);

    const distillAndFresh = page.getByRole("menuitem", {
      name: "Distill memory & start fresh",
      exact: true,
    });
    await expect.element(distillAndFresh).toBeVisible();
    await userEvent.click(distillAndFresh);

    await vi.waitFor(() => {
      expect(state.rotateHomeSession).toHaveBeenCalledTimes(1);
    });
    expect(state.rotateHomeSession).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        environmentId: state.environmentId,
        input: expect.objectContaining({
          botId,
          distillMemory: true,
        }),
      }),
    );
  });
});

import { RegistryContext } from "@effect/atom-react";
import {
  BotError,
  BotId,
  BotSuggestionId,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type BotGetResult,
  type BotHomeFile,
  type BotHomeFileRevision,
  type BotItem,
  type BotLookAroundView,
  type BotSendResult,
  type BotSkillListResult,
  type BotSkillReadResult,
  type BotSuggestion,
  type BotToolPolicyResult,
  type BotUpkeepView,
} from "@t3tools/contracts";
import { SCHEDULED_TASK_CLIENT_CAPABILITIES } from "@t3tools/client-runtime/scheduled-task-capabilities";
import { Atom } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

type InputProps = {
  readonly accessibilityLabel: string;
  readonly value: string;
  readonly editable?: boolean;
  readonly onChangeText: (value: string) => void;
};

const { Children, inputs, mocks } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => children,
  inputs: new Map<string, InputProps>(),
  mocks: {
    send: vi.fn(),
    write: vi.fn(),
    itemUpsert: vi.fn(),
    itemDelete: vi.fn(),
    handoff: vi.fn(),
    reply: vi.fn(),
    switchAgent: vi.fn(),
    rotateHomeSession: vi.fn(),
    upsertBot: vi.fn(),
    setTaskEnabled: vi.fn(),
    runTaskNow: vi.fn(),
    lookAroundSet: vi.fn(),
    lookAroundRun: vi.fn(),
    suggestionCreate: vi.fn(),
    suggestionUpdate: vi.fn(),
    suggestionDismiss: vi.fn(),
    suggestionConvert: vi.fn(),
    upkeepSet: vi.fn(),
    upkeepRun: vi.fn(),
    upkeepApply: vi.fn(),
    upkeepUndo: vi.fn(),
    skillWrite: vi.fn(),
    skillDelete: vi.fn(),
    toolPolicySet: vi.fn(),
    refresh: vi.fn(),
    selectDetail: vi.fn(),
    setParams: vi.fn(),
    bot: null as unknown,
    botError: null as string | null,
    files: {} as Record<string, unknown>,
    revisions: {} as Record<string, unknown[]>,
    threads: [] as unknown[],
    items: [] as unknown[],
    replies: [] as unknown[],
    handoffs: [] as unknown[],
    runs: [] as unknown[],
    tasks: [] as unknown[],
    lookAround: null as unknown,
    lookAroundError: null as string | null,
    suggestions: [] as BotSuggestion[],
    upkeep: null as unknown,
    upkeepError: null as string | null,
    skills: null as unknown,
    skillReads: {} as Record<string, unknown>,
    toolPolicy: null as unknown,
    scheduledTaskListInputs: [] as unknown[],
    requestCounter: 0,
  },
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  Image: () => null,
  useColorScheme: () => "light",
  View: Children,
  Pressable: ({
    children,
    onPress,
    disabled,
  }: {
    readonly children?: ReactNode;
    readonly onPress?: () => void;
    readonly disabled?: boolean;
  }) => (
    <button type="button" onClick={onPress} disabled={Boolean(disabled)}>
      {children}
    </button>
  ),
}));
vi.mock("react-native-svg", () => ({
  Svg: Children,
  Circle: () => null,
  Ellipse: () => null,
  Rect: () => null,
  Path: () => null,
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ navigate: vi.fn(), goBack: vi.fn(), setParams: mocks.setParams }),
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("../../components/ui/AppBar", () => ({
  AppBar: ({ title }: { readonly title: string }) => <h1>{title}</h1>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../files/FileMarkdownPreview", () => ({
  useMarkdownPreviewStyles: () => ({ nativeTextStyle: {} }),
}));
vi.mock("../../native/SelectableMarkdownText", () => ({
  SelectableMarkdownText: ({ markdown }: { readonly markdown: string }) => (
    <span data-markdown="true">{markdown}</span>
  ),
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  AppTextInput: (props: InputProps) => {
    inputs.set(props.accessibilityLabel, props);
    return null;
  },
}));
vi.mock("../../components/ui/Button", () => ({
  Button: ({
    label,
    onPress,
    disabled,
    loading,
  }: {
    readonly label: string;
    readonly onPress: () => void;
    readonly disabled?: boolean;
    readonly loading?: boolean;
  }) => (
    <button onClick={onPress} disabled={Boolean(disabled || loading)}>
      {label}
    </button>
  ),
}));
vi.mock("../../components/ui/ListRow", () => ({
  ListRow: ({
    label,
    meta,
    detail,
    onPress,
  }: {
    readonly label: string;
    readonly meta?: ReactNode;
    readonly detail?: string;
    readonly onPress: () => void;
  }) => (
    <button onClick={onPress}>
      <span>{label}</span>
      {meta}
      {detail ? <span>{detail}</span> : null}
    </button>
  ),
}));
vi.mock("../../components/ui/Notice", () => ({
  Notice: ({ message }: { readonly message: string }) => <div role="alert">{message}</div>,
}));
vi.mock("../../components/ui/Dialog", () => ({
  alert: vi.fn(),
  confirm: (request: { readonly onConfirm: () => void }) => request.onConfirm(),
}));
vi.mock("./components/SettingsSwitchRow", () => ({
  SettingsSwitchRow: ({
    label,
    subtitle,
    value,
    onValueChange,
    disabled,
  }: {
    readonly label: string;
    readonly subtitle?: string;
    readonly value: boolean | null;
    readonly onValueChange: (value: boolean) => void;
    readonly disabled?: boolean;
  }) => (
    <>
      <button
        type="button"
        onClick={() => onValueChange(value !== true)}
        disabled={Boolean(disabled)}
      >
        {label}
      </button>
      {subtitle ? <p>{subtitle}</p> : null}
    </>
  ),
}));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: Children }));
vi.mock("../../components/ui/SegmentedControl", () => ({
  SegmentedControl: ({
    options,
    onSelect,
  }: {
    readonly options: readonly { readonly value: string; readonly label: string }[];
    readonly onSelect: (value: string) => void;
  }) =>
    options.map(({ value, label }) => (
      <button key={value} onClick={() => onSelect(value)}>
        {label}
      </button>
    )),
}));
vi.mock("./components/SettingsScreen", () => ({ SettingsScreen: Children }));
vi.mock("./components/SettingsSection", () => ({
  SettingsSection: ({
    title,
    children,
    footer,
  }: {
    readonly title?: string;
    readonly children?: ReactNode;
    readonly footer?: string;
  }) => (
    <section>
      {title ? <h2>{title}</h2> : null}
      {children}
      {footer ? <p>{footer}</p> : null}
    </section>
  ),
}));
vi.mock("./settings-environment-filter", () => ({
  useSettingsEnvironmentFilter: () => ({
    availableTargets: [{ environmentId: "environment", label: "Environment" }],
  }),
}));
vi.mock("../layout/workspace/useAndroidWorkspaceNavigation", () => ({
  useWorkspaceBackNavigation: () => vi.fn(),
}));
vi.mock("../layout/workspace/useSelectWorkspaceDetail", () => ({
  useSelectWorkspaceDetail: () => mocks.selectDetail,
}));
vi.mock("../../state/workspace", () => ({
  useWorkspaceEnvironments: () => [
    {
      environmentId: "environment",
      environmentLabel: "Environment",
      connectionState: "connected",
    },
  ],
}));
vi.mock("../../state/entities", () => ({
  useProjects: () => [],
  useThreadShells: () => mocks.threads,
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (
    atom: {
      readonly type?: string;
      readonly kind?: string;
      readonly name?: string;
    } | null,
  ) => {
    if (atom?.type === "botGet") {
      return { data: mocks.bot, error: mocks.botError, refresh: mocks.refresh };
    }
    if (atom?.type === "file") {
      return { data: mocks.files[atom.kind ?? ""] ?? null, error: null, refresh: mocks.refresh };
    }
    if (atom?.type === "revisions") {
      return {
        data: { revisions: mocks.revisions[atom.kind ?? ""] ?? [] },
        error: null,
        refresh: mocks.refresh,
      };
    }
    if (atom?.type === "items") {
      return {
        data: { items: mocks.items, replies: mocks.replies, handoffs: mocks.handoffs },
        error: null,
        refresh: mocks.refresh,
      };
    }
    if (atom?.type === "bots") {
      const botData = mocks.bot as { readonly bot: unknown; readonly threads: unknown[] } | null;
      return {
        data: {
          bots: botData ? [botData.bot] : [],
          threads: botData ? botData.threads : [],
        },
        error: null,
        refresh: mocks.refresh,
      };
    }
    if (atom?.type === "runs") {
      return { data: { runs: mocks.runs }, error: null, refresh: mocks.refresh };
    }
    if (atom?.type === "tasks") {
      return { data: { tasks: mocks.tasks }, error: null, refresh: mocks.refresh };
    }
    if (atom?.type === "lookAround") {
      return { data: mocks.lookAround, error: mocks.lookAroundError, refresh: mocks.refresh };
    }
    if (atom?.type === "suggestions") {
      return {
        data: { suggestions: mocks.suggestions },
        error: null,
        refresh: mocks.refresh,
      };
    }
    if (atom?.type === "upkeep") {
      return { data: mocks.upkeep, error: mocks.upkeepError, refresh: mocks.refresh };
    }
    if (atom?.type === "skills") {
      return { data: mocks.skills, error: null, refresh: mocks.refresh };
    }
    if (atom?.type === "skillRead") {
      return {
        data: mocks.skillReads[atom.name ?? ""] ?? null,
        error: null,
        refresh: mocks.refresh,
      };
    }
    if (atom?.type === "toolPolicy") {
      return { data: mocks.toolPolicy, error: null, refresh: mocks.refresh };
    }
    return { data: null, error: null, refresh: mocks.refresh };
  },
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    botGet: () => ({ type: "botGet" }),
    botsLive: () => ({ type: "bots" }),
    botHomeFile: ({ input }: { readonly input: { readonly kind: string } }) => ({
      type: "file",
      kind: input.kind,
    }),
    botHomeFileRevisions: ({ input }: { readonly input: { readonly kind: string } }) => ({
      type: "revisions",
      kind: input.kind,
    }),
    sendBotMessage: { kind: "send", permissionAtom: () => Atom.make(true) },
    writeBotHomeFile: { kind: "write", permissionAtom: () => Atom.make(true) },
    botItemsLive: () => ({ type: "items" }),
    botRunsLive: () => ({ type: "runs" }),
    scheduledTasksLive: ({ input }: { readonly input: unknown }) => {
      mocks.scheduledTaskListInputs.push(input);
      return { type: "tasks" };
    },
    botsLookAroundGet: () => ({ type: "lookAround" }),
    botsSuggestionsSubscribe: () => ({ type: "suggestions" }),
    botsUpkeepGet: () => ({ type: "upkeep" }),
    botsSkillsList: () => ({ type: "skills" }),
    botsSkillRead: ({ input }: { readonly input: { readonly name: string } }) => ({
      type: "skillRead",
      name: input.name,
    }),
    botsToolPolicyGet: () => ({ type: "toolPolicy" }),
    configValueAtom: () => Atom.make(null),
    providersValueAtom: () =>
      Atom.make([
        {
          instanceId: ProviderInstanceId.make("codex"),
          enabled: true,
          installed: true,
          displayName: "Codex",
          auth: { status: "authenticated" },
          models: [
            { slug: "gpt-5.4", name: "GPT-5.4", isLegacy: false },
            { slug: "gpt-5.6", name: "GPT-5.6", isLegacy: false },
          ],
        },
      ]),
    upsertBotItem: { kind: "itemUpsert", permissionAtom: () => Atom.make(true) },
    deleteBotItem: { kind: "itemDelete", permissionAtom: () => Atom.make(true) },
    handoffBotItem: { kind: "handoff", permissionAtom: () => Atom.make(true) },
    replyToBotItem: { kind: "itemReply", permissionAtom: () => Atom.make(true) },
    switchBotAgent: { kind: "switchAgent", permissionAtom: () => Atom.make(true) },
    rotateBotHomeSession: { kind: "rotateHomeSession", permissionAtom: () => Atom.make(true) },
    upsertBot: { kind: "upsertBot", permissionAtom: () => Atom.make(true) },
    setScheduledTaskEnabled: { kind: "setTaskEnabled", permissionAtom: () => Atom.make(true) },
    runScheduledTaskNow: { kind: "runTaskNow", permissionAtom: () => Atom.make(true) },
    botsLookAroundSet: { kind: "lookAroundSet", permissionAtom: () => Atom.make(true) },
    botsLookAroundRun: { kind: "lookAroundRun", permissionAtom: () => Atom.make(true) },
    botsSuggestionCreate: { kind: "suggestionCreate", permissionAtom: () => Atom.make(true) },
    botsSuggestionUpdate: { kind: "suggestionUpdate", permissionAtom: () => Atom.make(true) },
    botsSuggestionDismiss: { kind: "suggestionDismiss", permissionAtom: () => Atom.make(true) },
    botsSuggestionConvert: { kind: "suggestionConvert", permissionAtom: () => Atom.make(true) },
    botsUpkeepSet: { kind: "upkeepSet", permissionAtom: () => Atom.make(true) },
    botsUpkeepRun: { kind: "upkeepRun", permissionAtom: () => Atom.make(true) },
    botsUpkeepApply: { kind: "upkeepApply", permissionAtom: () => Atom.make(true) },
    botsUpkeepUndo: { kind: "upkeepUndo", permissionAtom: () => Atom.make(true) },
    botsSkillWrite: { kind: "skillWrite", permissionAtom: () => Atom.make(true) },
    botsSkillDelete: { kind: "skillDelete", permissionAtom: () => Atom.make(true) },
    botsToolPolicySet: { kind: "toolPolicySet", permissionAtom: () => Atom.make(true) },
  },
}));
vi.mock("../../state/session", () => ({ readEnvironmentScope: () => true }));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: { readonly kind?: string }) => {
    switch (command.kind) {
      case "write":
        return mocks.write;
      case "itemUpsert":
        return mocks.itemUpsert;
      case "itemDelete":
        return mocks.itemDelete;
      case "handoff":
        return mocks.handoff;
      case "itemReply":
        return mocks.reply;
      case "switchAgent":
        return mocks.switchAgent;
      case "rotateHomeSession":
        return mocks.rotateHomeSession;
      case "upsertBot":
        return mocks.upsertBot;
      case "setTaskEnabled":
        return mocks.setTaskEnabled;
      case "runTaskNow":
        return mocks.runTaskNow;
      case "lookAroundSet":
        return mocks.lookAroundSet;
      case "lookAroundRun":
        return mocks.lookAroundRun;
      case "suggestionCreate":
        return mocks.suggestionCreate;
      case "suggestionUpdate":
        return mocks.suggestionUpdate;
      case "suggestionDismiss":
        return mocks.suggestionDismiss;
      case "suggestionConvert":
        return mocks.suggestionConvert;
      case "upkeepSet":
        return mocks.upkeepSet;
      case "upkeepRun":
        return mocks.upkeepRun;
      case "upkeepApply":
        return mocks.upkeepApply;
      case "upkeepUndo":
        return mocks.upkeepUndo;
      case "skillWrite":
        return mocks.skillWrite;
      case "skillDelete":
        return mocks.skillDelete;
      case "toolPolicySet":
        return mocks.toolPolicySet;
      default:
        return mocks.send;
    }
  },
}));
vi.mock("../../lib/uuid", () => ({
  uuidv4: () => {
    mocks.requestCounter += 1;
    return `request-${mocks.requestCounter}`;
  },
}));
vi.mock("@t3tools/client-runtime/errors", () => ({ errorDisplayMessage: () => null }));
vi.mock("@t3tools/client-runtime/state/runtime", () => ({
  isAtomCommandInterrupted: () => false,
  squashAtomCommandFailure: (result: { readonly cause?: unknown }) => result.cause ?? result,
}));

import { appAtomRegistry } from "../../state/atom-registry";
import { SettingsBotHomeRouteScreen } from "./SettingsBotHomeRouteScreen";

const environmentId = EnvironmentId.make("environment");
const botId = BotId.make("bot");
const projectId = ProjectId.make("project");

let root: Root;
let container: HTMLDivElement;

const failure = (cause: unknown) => ({ _tag: "Failure", cause });
const success = (value: unknown) => ({ _tag: "Success", value });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

const sendResult: BotSendResult = {
  botId,
  threadId: ThreadId.make("home-thread"),
  messageId: "message" as BotSendResult["messageId"],
  runId: null,
  status: "running",
  delivery: "started",
};

function homeFile(kind: BotHomeFile["kind"], revision: number, content: string): BotHomeFile {
  return {
    botId,
    kind,
    content,
    revision,
    contentHash: `hash-${kind}-${revision}`,
    updatedAt: "2026-01-02T00:00:00.000Z",
  };
}

function revision(
  kind: BotHomeFile["kind"],
  number: number,
  source: BotHomeFileRevision["source"],
): BotHomeFileRevision {
  return {
    botId,
    kind,
    revision: number,
    content: `${kind} ${number}`,
    contentHash: `hash-${number}`,
    createdAt: "2026-01-02T00:00:00.000Z",
    source,
  };
}

const botGet: BotGetResult = {
  bot: {
    id: botId,
    name: "Triage",
    purpose: "Watch issues",
    homeProjectId: projectId,
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "auto",
    interactionMode: "default",
    workspaceStrategy: { type: "root" },
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
  },
  threads: [
    {
      botId,
      threadId: ThreadId.make("home-thread"),
      kind: "home",
      updatedAt: "2026-01-03T00:00:00.000Z",
    },
    {
      botId,
      threadId: ThreadId.make("worker-thread"),
      kind: "worker",
      updatedAt: "2026-01-02T00:00:00.000Z",
    },
    {
      botId,
      threadId: ThreadId.make("scheduled-sync"),
      kind: "scheduled",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  ],
  soul: homeFile("soul", 2, "soul text"),
  memory: homeFile("memory", 1, "memory text"),
};

function render(extraParams?: {
  readonly itemId?: string;
  readonly tab?: "chat" | "home" | "automations" | "chats" | "files";
}) {
  act(() =>
    root.render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <SettingsBotHomeRouteScreen route={{ params: { environmentId, botId, ...extraParams } }} />
      </RegistryContext.Provider>,
    ),
  );
}

function button(label: string): HTMLButtonElement {
  const matches = Array.from(container.querySelectorAll("button")).filter(
    (element) => element.textContent === label,
  );
  if (matches.length === 0) throw new Error(`Missing button: ${label}`);
  return matches[0]!;
}

function buttonContaining(text: string): HTMLButtonElement {
  const matches = Array.from(container.querySelectorAll("button")).filter((element) =>
    element.textContent?.includes(text),
  );
  if (matches.length === 0) throw new Error(`Missing button containing: ${text}`);
  return matches[0]!;
}

function input(label: string): InputProps {
  const props = inputs.get(label);
  if (!props) throw new Error(`Missing input: ${label}`);
  return props;
}

function section(title: string): HTMLElement {
  const found = Array.from(container.querySelectorAll("section")).find(
    (element) => element.querySelector("h2")?.textContent === title,
  );
  if (!found) throw new Error(`Missing section: ${title}`);
  return found as HTMLElement;
}

function buttonInSection(title: string, label: string): HTMLButtonElement {
  const matches = Array.from(section(title).querySelectorAll("button")).filter(
    (element) => element.textContent === label,
  );
  if (matches.length === 0) throw new Error(`Missing button: ${title} / ${label}`);
  return matches[0]!;
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  root = createRoot(container);
  inputs.clear();
  mocks.send.mockReset();
  mocks.write.mockReset();
  mocks.itemUpsert.mockReset();
  mocks.itemDelete.mockReset();
  mocks.handoff.mockReset();
  mocks.switchAgent.mockReset();
  mocks.upsertBot.mockReset();
  mocks.setTaskEnabled.mockReset();
  mocks.runTaskNow.mockReset();
  mocks.lookAroundSet.mockReset();
  mocks.lookAroundRun.mockReset();
  mocks.suggestionCreate.mockReset();
  mocks.suggestionUpdate.mockReset();
  mocks.suggestionDismiss.mockReset();
  mocks.suggestionConvert.mockReset();
  mocks.upkeepSet.mockReset();
  mocks.upkeepRun.mockReset();
  mocks.upkeepApply.mockReset();
  mocks.upkeepUndo.mockReset();
  mocks.skillWrite.mockReset();
  mocks.skillDelete.mockReset();
  mocks.toolPolicySet.mockReset();
  mocks.refresh.mockReset();
  mocks.selectDetail.mockReset();
  mocks.setParams.mockReset();
  mocks.items = [];
  mocks.replies = [];
  mocks.handoffs = [];
  mocks.runs = [];
  mocks.tasks = [];
  mocks.bot = botGet;
  mocks.botError = null;
  mocks.files = {
    soul: homeFile("soul", 2, "soul text"),
    memory: homeFile("memory", 1, "memory text"),
  };
  mocks.revisions = {
    soul: [revision("soul", 2, "user"), revision("soul", 1, "agent")],
    memory: [],
  };
  mocks.lookAround = {
    botId,
    config: {
      enabled: true,
      cadence: {
        weekdays: [1, 2, 3, 4, 5],
        startHour: 9,
        endHour: 17,
        intervalHours: 4,
      },
    },
    status: {
      lastRunAt: "2026-01-02T00:00:00.000Z",
      lastStatus: "succeeded",
      lastSuggestionCount: 1,
      readOnly: {
        mode: "server-read-only",
        enforcedBy: "server",
        constraints: ["read-only tools"],
      },
    },
    nextRunAt: "2026-01-03T09:00:00.000Z",
  } satisfies BotLookAroundView;
  mocks.lookAroundError = null;
  mocks.suggestions = [
    {
      id: BotSuggestionId.make("suggestion-1"),
      botId,
      title: "Review failing CI",
      summary: "Two checks failed on main.",
      evidence: [{ kind: "note", label: "CI log" }],
      suggestedAction: "Open the failing checks",
      suggestedActionKind: "create_item",
      status: "new",
      source: "look_around",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-02T00:00:00.000Z",
    } satisfies BotSuggestion,
  ];
  mocks.upkeep = {
    botId,
    config: { enabled: true, frequency: "daily", hour: 3 },
    status: {
      lastRunAt: "2026-01-02T00:00:00.000Z",
      lastStatus: "succeeded",
      lastAppliedRevision: 1,
    },
    nextRunAt: "2026-01-03T03:00:00.000Z",
  } satisfies BotUpkeepView;
  mocks.upkeepError = null;
  mocks.skills = {
    botId,
    revision: 1,
    manifestHash: "manifest",
    skills: [
      {
        name: "review",
        description: "Review checklist",
        path: "skills/review/SKILL.md",
        bytes: 8,
        contentHash: "hash",
      },
    ],
  } satisfies BotSkillListResult;
  mocks.skillReads = {
    review: {
      botId,
      name: "review",
      content: "# Review",
      contentHash: "hash",
      revision: 1,
    } satisfies BotSkillReadResult,
  };
  mocks.toolPolicy = {
    botId,
    policy: { mode: "inherit", readOnly: false },
    effective: {
      mode: "inherit",
      readOnly: false,
      allowedCapabilities: [
        "look_around",
        "memory_upkeep",
        "skills",
        "items",
        "messaging",
        "templates",
        "suggestions",
        "threads",
        "tool_policy",
      ],
      deniedCapabilities: [],
    },
    enforcement: {
      enforced: ["T3 enforces capabilities."],
      sandboxDependent: ["Provider sandbox may limit shell access."],
    },
  } satisfies BotToolPolicyResult;
  mocks.scheduledTaskListInputs = [];
  mocks.threads = [
    { environmentId, id: ThreadId.make("home-thread"), title: "Home chats" },
    { environmentId, id: ThreadId.make("worker-thread"), title: "Worker chats" },
    { environmentId, id: ThreadId.make("scheduled-sync"), title: "Scheduled sync" },
  ];
  mocks.requestCounter = 0;
});

afterEach(() => {
  act(() => root.unmount());
});

describe("bot home", () => {
  it("keeps one request id across retries and starts a new one after a new message", async () => {
    mocks.send
      .mockResolvedValueOnce(failure(new Error("Network down")))
      .mockResolvedValueOnce(success(sendResult))
      .mockResolvedValueOnce(success(sendResult));
    render();

    act(() => input("Message").onChangeText("Hello bot"));
    await act(async () => button("Send").click());
    expect(container.textContent).toContain("Network down");
    expect(mocks.send).toHaveBeenLastCalledWith({
      environmentId,
      input: {
        botId,
        text: "Hello bot",
        mode: "auto",
        clientRequestId: "request-1",
      },
    });

    await act(async () => button("Send").click());
    expect(mocks.send).toHaveBeenLastCalledWith({
      environmentId,
      input: {
        botId,
        text: "Hello bot",
        mode: "auto",
        clientRequestId: "request-1",
      },
    });
    expect(container.textContent).toContain("Message sent");
    expect(container.textContent).toContain("Started");
    expect(input("Message").value).toBe("");

    act(() => input("Message").onChangeText("Next message"));
    await act(async () => button("Send").click());
    expect(mocks.send).toHaveBeenLastCalledWith({
      environmentId,
      input: {
        botId,
        text: "Next message",
        mode: "auto",
        clientRequestId: "request-2",
      },
    });

    act(() => button("Open thread").click());
    expect(mocks.selectDetail).toHaveBeenCalledWith({
      name: "Thread",
      params: { environmentId: "environment", threadId: "home-thread" },
    });
  });

  it("lists home, worker, and scheduled threads and opens one", () => {
    render();
    act(() => button("Chats").click());
    expect(container.textContent).toContain("Home chats");
    expect(container.textContent).toContain("Worker chats");
    expect(container.textContent).toContain("Scheduled sync");
    expect(container.textContent).toContain("Scheduled");

    const scheduledRow = Array.from(container.querySelectorAll("button")).find((element) =>
      element.textContent?.includes("Scheduled sync"),
    );
    if (!scheduledRow) throw new Error("Missing scheduled thread row");
    act(() => scheduledRow.click());
    expect(mocks.selectDetail).toHaveBeenCalledWith({
      name: "Thread",
      params: { environmentId: "environment", threadId: "scheduled-sync" },
    });
  });

  it("offers a reload after a soul revision conflict", async () => {
    mocks.write.mockResolvedValue(failure(new BotError({ reason: "revision_conflict" })));
    render();
    act(() => button("Files").click());
    expect(container.textContent).toContain("soul text");
    act(() => button("Edit").click());

    act(() => input("Soul (soul.md)").onChangeText("new soul"));
    await act(async () => buttonInSection("Soul (soul.md)", "Save").click());
    expect(mocks.write).toHaveBeenCalledWith({
      environmentId,
      input: { botId, kind: "soul", content: "new soul", expectedRevision: 2 },
    });
    expect(container.textContent).toContain("changed since you loaded it");

    act(() => button("Reload latest version").click());
    expect(mocks.refresh).toHaveBeenCalledTimes(2);
  });
});

describe("bot home phase 2 sections", () => {
  const item = (overrides: Partial<BotItem>): BotItem => ({
    id: "item-1" as BotItem["id"],
    botId,
    title: "Approve deploy",
    body: "Deploy notes",
    status: "needs_you",
    waitingReason: "Which environment?",
    suggestedReplies: ["staging"],
    assignee: "bot",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
    ...overrides,
  });

  it("submits a suggested reply through the server item reply command", async () => {
    const needsYou = item({});
    mocks.items = [needsYou];
    mocks.reply.mockResolvedValue(
      success({
        item: { ...needsYou, status: "in_progress", waitingReason: undefined },
        resolvedRuntimeRequestId: "runtime-request-1",
      }),
    );
    render();
    act(() => button("Home (1)").click());
    act(() => buttonContaining("Approve deploy").click());

    await act(async () => button("staging").click());
    expect(mocks.reply).toHaveBeenCalledWith({
      environmentId,
      input: {
        itemId: needsYou.id,
        text: "staging",
        clientRequestId: expect.any(String),
      },
    });
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.itemUpsert).not.toHaveBeenCalled();
  });

  it("hands off an item to the user and creates a new item from the inline form", async () => {
    const open = item({
      status: "open",
      waitingReason: undefined,
      suggestedReplies: [],
    });
    mocks.items = [open];
    mocks.handoff.mockResolvedValue(
      success({
        item: { ...open, assignee: "user", status: "needs_you", waitingReason: "Waiting." },
        handoff: {
          id: "handoff-1" as never,
          itemId: open.id,
          botId,
          from: "bot",
          to: "user",
          createdAt: "2026-01-03T00:00:00.000Z",
        },
      }),
    );
    mocks.itemUpsert.mockResolvedValue(success({ item: open }));
    render();
    act(() => button("Home").click());
    act(() => button("Planned 1").click());
    act(() => buttonContaining("Approve deploy").click());

    await act(async () => button("Hand off to user").click());
    expect(mocks.handoff).toHaveBeenCalledWith({
      environmentId,
      input: { itemId: open.id, to: "user", clientRequestId: expect.any(String) },
    });

    act(() => button("← Home · Triage").click());
    act(() => input("Item title").onChangeText("Check logs"));
    act(() => input("Item notes").onChangeText("Look at CI"));
    await act(async () => button("Add item").click());
    expect(mocks.itemUpsert).toHaveBeenCalledWith({
      environmentId,
      input: expect.objectContaining({
        botId,
        title: "Check logs",
        body: "Look at CI",
        status: "open",
        clientRequestId: expect.any(String),
      }),
    });
  });

  it("switches the bot agent from the model list", async () => {
    mocks.switchAgent.mockResolvedValue(
      success({ bot: botGet.bot, threadId: null, appliedToThread: false }),
    );
    render();
    act(() => button("Files").click());
    act(() => buttonContaining("Bot configuration").click());

    act(() => button("Change agent").click());
    await act(async () => button("Codex · GPT-5.6").click());
    expect(mocks.switchAgent).toHaveBeenCalledWith({
      environmentId,
      input: {
        botId,
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.6" },
        clientRequestId: expect.any(String),
      },
    });
  });

  it("pauses and runs bot automations and lists run history", async () => {
    mocks.tasks = [
      {
        id: "task-1",
        title: "Morning triage",
        prompt: "Check issues",
        enabled: true,
        schedule: { type: "interval", everyMs: 3_600_000 },
        projectId,
        botId,
        threadId: null,
        workspaceStrategy: { type: "root" },
        modelSelection: botGet.bot.modelSelection,
        runtimeMode: "auto",
        interactionMode: "default",
        createdBy: "user",
        creationSource: "web",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        nextRunAt: null,
        lastRunAt: null,
        lastRunStatus: "never",
        lastRunError: null,
        runCount: 0,
      },
    ];
    mocks.runs = [
      {
        id: "run-1",
        botId,
        sourceKind: "automation",
        commandId: "command-1",
        modelSelection: botGet.bot.modelSelection,
        status: "failed",
        startedAt: "2026-01-02T00:00:00.000Z",
        error: "Provider timed out",
      },
    ];
    mocks.setTaskEnabled.mockResolvedValue(success({ task: mocks.tasks[0] }));
    mocks.runTaskNow.mockResolvedValue(success({}));
    render();
    act(() => button("Automations").click());

    expect(container.textContent).toContain("Morning triage");
    expect(mocks.scheduledTaskListInputs).toContainEqual({
      capabilities: SCHEDULED_TASK_CLIENT_CAPABILITIES,
    });
    await act(async () => button("Pause").click());
    expect(mocks.setTaskEnabled).toHaveBeenCalledWith({
      environmentId,
      input: {
        id: "task-1",
        enabled: false,
        capabilities: SCHEDULED_TASK_CLIENT_CAPABILITIES,
      },
    });
    await act(async () => button("Run now").click());
    expect(mocks.runTaskNow).toHaveBeenCalledWith({
      environmentId,
      input: { id: "task-1", capabilities: SCHEDULED_TASK_CLIENT_CAPABILITIES },
    });
    act(() => button("Chats").click());
    expect(container.textContent).toContain("Provider timed out");
  });

  it("shows skipped automation status, precheck results, and look-around run history", () => {
    mocks.tasks = [
      {
        id: "task-1",
        title: "Morning triage",
        prompt: "Check issues",
        enabled: true,
        schedule: { type: "fixed_time", timeOfDay: "09:00" },
        projectId,
        botId,
        threadId: null,
        workspaceStrategy: { type: "root" },
        modelSelection: botGet.bot.modelSelection,
        runtimeMode: "auto",
        interactionMode: "default",
        createdBy: "user",
        creationSource: "web",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        nextRunAt: null,
        lastRunAt: null,
        lastRunStatus: "skipped",
        lastRunError: "Precheck exited 3",
        runCount: 0,
        precheck: { command: "test -f ready", timeoutMs: 5000, maxOutputBytes: 4096 },
        lastPrecheck: {
          status: "skipped",
          exitCode: 3,
          output: "",
          outputTruncated: false,
          error: null,
          ranAt: "2026-01-02T00:00:00.000Z",
        },
      },
    ];
    mocks.runs = [
      {
        id: "run-1",
        botId,
        sourceKind: "automation",
        automationKind: "look_around",
        commandId: "command-1",
        modelSelection: botGet.bot.modelSelection,
        status: "skipped",
        startedAt: "2026-01-02T00:00:00.000Z",
      },
    ];
    render();
    act(() => button("Automations").click());

    const automations = section("Automations");
    expect(automations.textContent).toContain("Skipped");
    expect(automations.textContent).toContain("Precheck skipped (exit 3)");
    expect(automations.textContent).toContain(
      "Precheck: test -f ready · timeout 5000 ms · max output 4096 bytes",
    );
    expect(automations.textContent).toContain("Precheck exited 3");
    act(() => button("Chats").click());
    const runs = section("Run history");
    expect(runs.textContent).toContain("Look around");
    expect(runs.textContent).toContain("Skipped");
  });
});

describe("bot home phase 3 sections", () => {
  it("saves look around settings and runs look around now", async () => {
    mocks.lookAroundSet.mockResolvedValue(success({}));
    mocks.lookAroundRun.mockResolvedValue(
      success({
        botId,
        status: "succeeded",
        suggestionIds: ["suggestion-new"],
        readOnly: {
          mode: "server-read-only",
          enforcedBy: "server",
          constraints: ["read-only tools"],
        },
      }),
    );
    render();
    act(() => button("Automations").click());

    act(() => buttonInSection("Look around", "Enabled").click());
    await act(async () => buttonInSection("Look around", "Save").click());
    expect(mocks.lookAroundSet).toHaveBeenCalledWith({
      environmentId,
      input: {
        botId,
        enabled: false,
        cadence: {
          weekdays: [1, 2, 3, 4, 5],
          startHour: 9,
          endHour: 17,
          intervalHours: 4,
        },
      },
    });
    expect(container.textContent).toContain("Look around settings saved.");

    await act(async () => buttonInSection("Look around", "Run now").click());
    expect(mocks.lookAroundRun).toHaveBeenCalledWith({
      environmentId,
      input: { botId, trigger: "manual" },
    });
    expect(container.textContent).toContain("1 suggestion created.");
    expect(container.textContent).toContain("Read-only enforced by server");
  });

  it("creates, dismisses, and converts suggestions", async () => {
    mocks.suggestionCreate.mockResolvedValue(success({ suggestion: mocks.suggestions[0] }));
    mocks.suggestionDismiss.mockResolvedValue(
      success({ suggestion: { ...mocks.suggestions[0], status: "dismissed" } }),
    );
    mocks.suggestionConvert.mockResolvedValue(
      success({
        suggestion: { ...mocks.suggestions[0], status: "converted" },
        threadId: ThreadId.make("new-thread"),
      }),
    );
    render();
    act(() => button("Home").click());

    act(() => buttonInSection("Suggestions", "New suggestion").click());
    expect(section("New suggestion").textContent).not.toContain("Add a title.");
    act(() => input("Suggestion title").onChangeText("Check logs"));
    act(() => input("Suggestion summary").onChangeText("Look at CI"));
    act(() => input("Suggested action").onChangeText("Inspect CI logs"));
    await act(async () => buttonInSection("New suggestion", "Create suggestion").click());
    expect(mocks.suggestionCreate).toHaveBeenCalledWith({
      environmentId,
      input: {
        botId,
        title: "Check logs",
        summary: "Look at CI",
        suggestedAction: "Inspect CI logs",
        suggestedActionKind: "create_item",
        evidence: [],
        clientRequestId: "request-1",
      },
    });
    expect(container.textContent).toContain("Suggestion created.");

    await act(async () => buttonInSection("Suggestions", "Dismiss").click());
    expect(mocks.suggestionDismiss).toHaveBeenCalledWith({
      environmentId,
      input: { suggestionId: "suggestion-1" },
    });
    expect(container.textContent).toContain("Suggestion dismissed.");

    act(() => buttonInSection("Suggestions", "Convert").click());
    const convert = section("Convert suggestion");
    act(() =>
      Array.from(convert.querySelectorAll("button"))
        .find((element) => element.textContent === "Thread")!
        .click(),
    );
    await act(async () => buttonInSection("Convert suggestion", "Convert to thread").click());
    expect(mocks.suggestionConvert).toHaveBeenCalledWith({
      environmentId,
      input: {
        suggestionId: "suggestion-1",
        target: "thread",
        clientRequestId: "request-2",
      },
    });
    expect(container.textContent).toContain("Started a new thread.");
    act(() => button("Open thread").click());
    expect(mocks.selectDetail).toHaveBeenCalledWith({
      name: "Thread",
      params: { environmentId: "environment", threadId: "new-thread" },
    });
  });

  it("saves memory upkeep config, applies a proposal, and reloads after a conflict", async () => {
    mocks.upkeepSet.mockResolvedValue(success({}));
    mocks.upkeepRun.mockResolvedValue(
      success({
        botId,
        status: "skipped",
        reason: "proposal_required",
        applied: false,
      }),
    );
    mocks.upkeepApply.mockResolvedValue(
      success({
        botId,
        status: "succeeded",
        applied: true,
        memory: homeFile("memory", 2, "updated memory"),
      }),
    );
    render();
    act(() => button("Automations").click());

    act(() => buttonInSection("Memory upkeep", "Enabled").click());
    await act(async () => buttonInSection("Memory upkeep", "Save").click());
    expect(mocks.upkeepSet).toHaveBeenCalledWith({
      environmentId,
      input: { botId, enabled: false, frequency: "daily", hour: 3, weekday: 1 },
    });
    expect(container.textContent).toContain("Memory upkeep settings saved.");

    await act(async () => buttonInSection("Memory upkeep", "Run check").click());
    expect(mocks.upkeepRun).toHaveBeenCalledWith({
      environmentId,
      input: { botId, trigger: "manual" },
    });
    expect(input("Proposed memory.md").value).toBe("memory text");

    act(() => input("Proposed memory.md").onChangeText("updated memory"));
    await act(async () => buttonInSection("Memory proposal", "Apply proposal").click());
    expect(mocks.upkeepApply).toHaveBeenCalledWith({
      environmentId,
      input: {
        botId,
        content: "updated memory",
        expectedRevision: 1,
        clientRequestId: "request-1",
      },
    });
    expect(container.textContent).toContain("Memory updated to revision 2.");
    expect(section("Memory proposal").textContent).not.toContain("cannot be empty");
  });

  it("reloads memory and revisions after an upkeep revision conflict", async () => {
    mocks.upkeepRun.mockResolvedValue(
      success({
        botId,
        status: "skipped",
        reason: "proposal_required",
        applied: false,
      }),
    );
    mocks.upkeepApply.mockResolvedValue(failure(new BotError({ reason: "revision_conflict" })));
    render();
    act(() => button("Automations").click());

    await act(async () => buttonInSection("Memory upkeep", "Run check").click());
    act(() => input("Proposed memory.md").onChangeText("new memory"));
    await act(async () => buttonInSection("Memory proposal", "Apply proposal").click());
    expect(container.textContent).toContain("memory.md changed since you loaded it");
    const before = mocks.refresh.mock.calls.length;
    act(() => button("Reload memory").click());
    expect(mocks.refresh.mock.calls.length).toBe(before + 3);
  });

  it("undoes the last agent memory upkeep", async () => {
    mocks.files.memory = homeFile("memory", 2, "memory 2");
    mocks.revisions.memory = [revision("memory", 2, "agent"), revision("memory", 1, "user")];
    mocks.upkeep = {
      ...(mocks.upkeep as Record<string, unknown>),
      status: {
        ...(mocks.upkeep as { status: Record<string, unknown> }).status,
        lastAppliedRevision: 2,
      },
    };
    mocks.upkeepUndo.mockResolvedValue(
      success({
        botId,
        memory: homeFile("memory", 3, "memory 1"),
        restoredFromRevision: 1,
      }),
    );
    render();
    act(() => button("Automations").click());

    await act(async () => buttonInSection("Memory proposal", "Undo last upkeep").click());
    expect(mocks.upkeepUndo).toHaveBeenCalledWith({
      environmentId,
      input: { botId, expectedRevision: 2 },
    });
    expect(container.textContent).toContain("Memory restored");
    expect(container.textContent).toContain("Restored revision 1 as revision 3.");
  });

  it("edits, validates, creates, and deletes skills", async () => {
    mocks.skillWrite.mockResolvedValue(success({}));
    mocks.skillDelete.mockResolvedValue(success({}));
    render();
    act(() => button("Files").click());
    act(() => buttonContaining("Bot configuration").click());

    expect(section("Skills").textContent).toContain("Review checklist");
    act(() => buttonInSection("Skills", "Edit").click());
    expect(input("Skill content").value).toBe("# Review");
    act(() => input("Skill content").onChangeText("# Review v2"));
    await act(async () => buttonInSection("Edit skill", "Save skill").click());
    expect(mocks.skillWrite).toHaveBeenCalledWith({
      environmentId,
      input: { botId, name: "review", content: "# Review v2" },
    });
    expect(container.textContent).toContain("Skill saved.");

    act(() => buttonInSection("Skills", "New skill").click());
    act(() => input("Skill name").onChangeText("review"));
    expect(section("New skill").textContent).toContain("already exists");
    act(() => input("Skill name").onChangeText("triage"));
    act(() => input("Skill content").onChangeText("Triage steps"));
    await act(async () => buttonInSection("New skill", "Create skill").click());
    expect(mocks.skillWrite).toHaveBeenLastCalledWith({
      environmentId,
      input: { botId, name: "triage", content: "Triage steps" },
    });

    await act(async () => buttonInSection("Skills", "Delete").click());
    expect(mocks.skillDelete).toHaveBeenCalledWith({
      environmentId,
      input: { botId, name: "review" },
    });
    expect(container.textContent).toContain("Skill deleted.");
  });

  it("shows the effective tool policy and saves an override", async () => {
    mocks.toolPolicySet.mockResolvedValue(success({}));
    render();
    act(() => button("Files").click());
    act(() => buttonContaining("Bot configuration").click());

    const policy = section("Tool policy");
    expect(policy.textContent).toContain("Effective policy");
    expect(policy.textContent).toContain("T3 enforces capabilities.");
    expect(policy.textContent).toContain("Provider sandbox may limit shell access.");

    act(() => buttonInSection("Tool policy", "Override").click());
    act(() => buttonInSection("Tool policy", "Selected capabilities").click());
    expect(policy.textContent).toContain(
      "An override policy must allow at least one capability or all capabilities.",
    );
    const itemsChips = Array.from(policy.querySelectorAll("button")).filter(
      (element) => element.textContent === "Items",
    );
    act(() => itemsChips[0]!.click());
    await act(async () => buttonInSection("Tool policy", "Save policy").click());
    expect(mocks.toolPolicySet).toHaveBeenCalledWith({
      environmentId,
      input: {
        botId,
        policy: { mode: "override", readOnly: false, allowedCapabilities: ["items"] },
      },
    });
    expect(container.textContent).toContain("Tool policy saved.");
  });

  it("locks suggestion list actions while an editor is open or saving", async () => {
    const first = mocks.suggestions[0]!;
    mocks.suggestions = [
      first,
      { ...first, id: BotSuggestionId.make("suggestion-2"), title: "Second suggestion" },
    ];
    const pending = deferred<unknown>();
    mocks.suggestionCreate.mockReturnValue(pending.promise);
    render();
    act(() => button("Home").click());

    act(() => buttonInSection("Suggestions", "New suggestion").click());
    expect(buttonInSection("Suggestions", "New suggestion").disabled).toBe(true);
    expect(buttonInSection("Suggestions", "Edit").disabled).toBe(true);
    act(() => input("Suggestion title").onChangeText("Check logs"));
    act(() => input("Suggested action").onChangeText("Inspect CI"));
    await act(async () => buttonInSection("New suggestion", "Create suggestion").click());
    expect(buttonInSection("New suggestion", "Cancel").disabled).toBe(true);
    expect(buttonInSection("Suggestions", "New suggestion").disabled).toBe(true);
    expect(buttonInSection("Suggestions", "Edit").disabled).toBe(true);

    await act(async () => pending.resolve(success({ suggestion: first })));
    expect(container.textContent).toContain("Suggestion created.");
    expect(buttonInSection("Suggestions", "New suggestion").disabled).toBe(false);
  });

  it("prevents replacing an open suggestion editor with another row action", () => {
    const first = mocks.suggestions[0]!;
    mocks.suggestions = [
      first,
      { ...first, id: BotSuggestionId.make("suggestion-2"), title: "Second suggestion" },
    ];
    render();
    act(() => button("Home").click());

    act(() => buttonInSection("Suggestions", "Edit").click());
    const editButtons = Array.from(section("Suggestions").querySelectorAll("button")).filter(
      (element) => element.textContent === "Edit",
    );
    expect(editButtons).toHaveLength(2);
    expect(editButtons.every((element) => (element as HTMLButtonElement).disabled)).toBe(true);
    expect(buttonInSection("Suggestions", "Convert").disabled).toBe(true);
    expect(buttonInSection("Suggestions", "Dismiss").disabled).toBe(true);
    expect(buttonInSection("Suggestions", "New suggestion").disabled).toBe(true);

    act(() => input("Suggestion title").onChangeText("Unsaved draft"));
    act(() => editButtons[1]!.click());
    expect(input("Suggestion title").value).toBe("Unsaved draft");
  });

  it("locks skill list actions while an editor is open or saving", async () => {
    const pending = deferred<unknown>();
    mocks.skillWrite.mockReturnValue(pending.promise);
    render();
    act(() => button("Files").click());
    act(() => buttonContaining("Bot configuration").click());

    act(() => buttonInSection("Skills", "Edit").click());
    expect(input("Skill content").value).toBe("# Review");
    expect(buttonInSection("Skills", "New skill").disabled).toBe(true);
    expect(buttonInSection("Skills", "Edit").disabled).toBe(true);
    expect(buttonInSection("Skills", "Delete").disabled).toBe(true);
    act(() => input("Skill content").onChangeText("# Review v2"));
    await act(async () => buttonInSection("Edit skill", "Save skill").click());
    expect(buttonInSection("Edit skill", "Cancel").disabled).toBe(true);
    expect(buttonInSection("Skills", "New skill").disabled).toBe(true);

    await act(async () => pending.resolve(success({})));
    expect(container.textContent).toContain("Skill saved.");
    expect(buttonInSection("Skills", "New skill").disabled).toBe(false);
  });

  it("prevents replacing an open skill editor with another row action", () => {
    const skills = mocks.skills as {
      readonly botId: typeof botId;
      readonly revision: number;
      readonly manifestHash: string;
      readonly skills: readonly {
        readonly name: string;
        readonly description: string;
        readonly path: string;
        readonly bytes: number;
        readonly contentHash: string;
      }[];
    };
    mocks.skills = {
      ...skills,
      skills: [
        ...skills.skills,
        {
          name: "triage",
          description: "Triage checklist",
          path: "skills/triage/SKILL.md",
          bytes: 9,
          contentHash: "hash-2",
        },
      ],
    };
    mocks.skillReads.triage = {
      botId,
      name: "triage",
      content: "# Triage",
      contentHash: "hash-2",
      revision: 1,
    } satisfies BotSkillReadResult;
    render();
    act(() => button("Files").click());
    act(() => buttonContaining("Bot configuration").click());

    act(() => buttonInSection("Skills", "Edit").click());
    const editButtons = Array.from(section("Skills").querySelectorAll("button")).filter(
      (element) => element.textContent === "Edit",
    );
    expect(editButtons).toHaveLength(2);
    expect(editButtons.every((element) => (element as HTMLButtonElement).disabled)).toBe(true);
    const deleteButtons = Array.from(section("Skills").querySelectorAll("button")).filter(
      (element) => element.textContent === "Delete",
    );
    expect(deleteButtons.every((element) => (element as HTMLButtonElement).disabled)).toBe(true);
    expect(buttonInSection("Skills", "New skill").disabled).toBe(true);

    act(() => input("Skill content").onChangeText("# Unsaved"));
    act(() => editButtons[1]!.click());
    expect(input("Skill content").value).toBe("# Unsaved");
  });

  it("keeps automation actions available and offers retry when status queries fail", async () => {
    mocks.lookAroundError = "Look around failed";
    mocks.upkeepError = "Upkeep failed";
    mocks.lookAroundRun.mockResolvedValue(
      success({
        botId,
        status: "succeeded",
        suggestionIds: [],
        readOnly: {
          mode: "server-read-only",
          enforcedBy: "server",
          constraints: ["read-only tools"],
        },
      }),
    );
    mocks.upkeepRun.mockResolvedValue(
      success({
        botId,
        status: "skipped",
        reason: "no_new_conversations",
        applied: false,
      }),
    );
    render();
    act(() => button("Automations").click());

    expect(section("Look around").textContent).toContain("Look around failed");
    expect(section("Memory upkeep").textContent).toContain("Upkeep failed");
    const beforeLookAroundRetry = mocks.refresh.mock.calls.length;
    act(() => buttonInSection("Look around", "Retry").click());
    expect(mocks.refresh.mock.calls.length).toBe(beforeLookAroundRetry + 1);
    await act(async () => buttonInSection("Look around", "Run now").click());
    expect(mocks.lookAroundRun).toHaveBeenCalledWith({
      environmentId,
      input: { botId, trigger: "manual" },
    });

    const beforeUpkeepRetry = mocks.refresh.mock.calls.length;
    act(() => buttonInSection("Memory upkeep", "Retry").click());
    expect(mocks.refresh.mock.calls.length).toBe(beforeUpkeepRetry + 1);
    await act(async () => buttonInSection("Memory upkeep", "Run check").click());
    expect(mocks.upkeepRun).toHaveBeenCalledWith({
      environmentId,
      input: { botId, trigger: "manual" },
    });
  });

  it("does not show required-field errors on untouched proposal and suggestion forms", () => {
    render();
    act(() => button("Home").click());
    expect(container.textContent).not.toContain("The memory proposal cannot be empty.");
    act(() => buttonInSection("Suggestions", "New suggestion").click());
    expect(section("New suggestion").textContent).not.toContain("Add a title.");
    act(() => input("Suggestion title").onChangeText(" "));
    expect(section("New suggestion").textContent).toContain("Add a title.");
  });

  it("shows first-run onboarding for a brand-new bot without empty status sections", () => {
    mocks.bot = {
      ...botGet,
      bot: { ...botGet.bot, homeThreadId: undefined },
      threads: [],
    };
    mocks.items = [];
    render();

    expect(container.textContent).toContain("Give it a first job");
    expect(container.textContent).not.toContain("No active items right now.");
  });

  it("opens Level-2 item detail with Activity & decisions and in-place reply from Active Dispatch Strip, and browses Files folder", async () => {
    const activeItem: BotItem = {
      id: "item-active" as BotItem["id"],
      botId,
      title: "Fix flaky CI",
      body: "Check retry loop",
      status: "needs_you",
      waitingReason: "Approve retry limit?",
      suggestedReplies: [],
      assignee: "bot",
      workerThreadId: ThreadId.make("worker-thread"),
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-02T00:00:00.000Z",
    };
    mocks.items = [activeItem];
    mocks.replies = [
      {
        id: "reply-1",
        itemId: activeItem.id,
        botId,
        text: "Approved 3 retries",
        resolvedRuntimeRequestId: "req-1",
        createdAt: "2026-01-03T00:00:00.000Z",
      },
    ];
    mocks.revisions.memory = [revision("memory", 1, "agent")];
    mocks.reply.mockResolvedValue(
      success({
        item: { ...activeItem, status: "in_progress", waitingReason: undefined },
      }),
    );
    mocks.lookAroundRun.mockResolvedValue(
      success({
        botId,
        status: "succeeded",
        suggestionIds: [],
        readOnly: {
          mode: "server-read-only",
          enforcedBy: "server",
          constraints: [],
        },
      }),
    );

    render();

    // Chat is default and shows Active Dispatch Strip; tapping the item opens Level-2 detail in Home
    expect(section("Active work").textContent).toContain("1 needs you");
    expect(section("Active work").textContent).toContain("Fix flaky CI");
    act(() => buttonInSection("Active work", "Fix flaky CI").click());

    // Level-2 Item Detail shows Activity & decisions timeline and in-place reply composer
    const activity = section("Activity & decisions");
    expect(activity.textContent).toContain("Created item");
    expect(activity.textContent).toContain("Approved 3 retries");
    expect(activity.textContent).toContain("Waiting for your input");
    expect(activity.textContent).toContain("Approve retry limit?");

    act(() => input("Reply to item").onChangeText("Use 2 retries instead"));
    await act(async () => buttonInSection("Reply", "Send").click());
    expect(mocks.reply).toHaveBeenCalledWith({
      environmentId,
      input: {
        itemId: activeItem.id,
        text: "Use 2 retries instead",
        clientRequestId: expect.any(String),
      },
    });

    // Back to Home list shows Suggestions with Look around trigger
    act(() => button("← Home · Triage").click());
    await act(async () => buttonInSection("Suggestions", "Look around").click());
    expect(mocks.lookAroundRun).toHaveBeenCalledWith({
      environmentId,
      input: { botId },
    });

    // Files tab shows Bot folder with SOUL.md, MEMORY.md, skills, Decisions & activity log, Bot configuration
    act(() => button("Files").click());
    const folder = section("Bot folder");
    expect(folder.textContent).toContain("SOUL.md");
    expect(folder.textContent).toContain("MEMORY.md");
    expect(folder.textContent).toContain("review");
    expect(folder.textContent).toContain("Decisions & activity log");
    expect(folder.textContent).toContain("Bot configuration");
    expect(section("SOUL.md").textContent).toContain("soul text");
    expect(section("SOUL.md").querySelector('[data-markdown="true"]')).not.toBeNull();
    act(() => buttonInSection("SOUL.md", "Source").click());
    expect(section("SOUL.md").querySelector('[data-markdown="true"]')).toBeNull();
    expect(section("SOUL.md").textContent).toContain("soul text");
    act(() => buttonInSection("SOUL.md", "Preview").click());
    expect(section("SOUL.md").querySelector('[data-markdown="true"]')).not.toBeNull();

    // Read-first skill preview
    act(() => buttonContaining("review").click());
    expect(section("skills/review/SKILL.md").textContent).toContain("# Review");
    expect(
      section("skills/review/SKILL.md").querySelector('[data-markdown="true"]'),
    ).not.toBeNull();
    act(() => buttonInSection("skills/review/SKILL.md", "Source").click());
    expect(section("skills/review/SKILL.md").querySelector('[data-markdown="true"]')).toBeNull();
    expect(section("skills/review/SKILL.md").textContent).toContain("# Review");

    // Decisions & activity log
    act(() => buttonContaining("Decisions & activity log").click());
    const log = section("Decisions & memory log");
    expect(log.textContent).toContain("Fix flaky CI");
    expect(log.textContent).toContain("Approved 3 retries");
    expect(log.textContent).toContain("MEMORY.md · Revision #1");

    act(() => buttonInSection("Decisions & memory log", "View thread").click());
    expect(mocks.selectDetail).toHaveBeenCalledWith({
      name: "Thread",
      params: { environmentId: "environment", threadId: "worker-thread" },
    });
  });

  it("syncs in-place route.params itemId and tab updates and clears consumed params", () => {
    const activeItem: BotItem = {
      id: "item-deeplink" as BotItem["id"],
      botId,
      title: "Approve rollout",
      body: "Ready for release",
      status: "needs_you",
      suggestedReplies: [],
      assignee: "user",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-02T00:00:00.000Z",
    };
    mocks.items = [activeItem];

    // Mount on default Chat tab
    render();
    expect(mocks.setParams).not.toHaveBeenCalled();

    // Update route.params in place with itemId -> switches to Home detail and clears params
    render({ itemId: activeItem.id });
    expect(container.textContent).toContain("Approve rollout");
    expect(container.textContent).toContain("← Home · Triage");
    expect(mocks.setParams).toHaveBeenLastCalledWith({ itemId: undefined, tab: undefined });

    // Simulate cleared params, then tap ← Home · Triage to close detail
    render();
    act(() => button("← Home · Triage").click());
    expect(container.textContent).not.toContain("← Home · Triage");

    // Re-tapping the same itemId re-opens detail
    render({ itemId: activeItem.id });
    expect(container.textContent).toContain("← Home · Triage");

    // Updating route.params with tab: "chats" switches to Chats tab and clears params
    render();
    render({ tab: "chats" });
    expect(section("Home chat").textContent).toBeDefined();
    expect(mocks.setParams).toHaveBeenLastCalledWith({ itemId: undefined, tab: undefined });
  });
});

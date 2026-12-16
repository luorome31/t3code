import { RegistryContext } from "@effect/atom-react";
import {
  BotError,
  BotId,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type BotGetResult,
  type BotHomeFile,
  type BotHomeFileRevision,
  type BotItem,
  type BotSendResult,
} from "@t3tools/contracts";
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
    handoff: vi.fn(),
    switchAgent: vi.fn(),
    upsertBot: vi.fn(),
    setTaskEnabled: vi.fn(),
    runTaskNow: vi.fn(),
    refresh: vi.fn(),
    selectDetail: vi.fn(),
    bot: null as unknown,
    botError: null as string | null,
    files: {} as Record<string, unknown>,
    revisions: {} as Record<string, unknown[]>,
    threads: [] as unknown[],
    items: [] as unknown[],
    runs: [] as unknown[],
    tasks: [] as unknown[],
    requestCounter: 0,
  },
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  View: Children,
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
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
vi.mock("../layout/workspace/useSelectWorkspaceDetail", () => ({
  useSelectWorkspaceDetail: () => mocks.selectDetail,
}));
vi.mock("../../state/entities", () => ({
  useThreadShells: () => mocks.threads,
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (atom: { readonly type?: string; readonly kind?: string } | null) => {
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
      return { data: { items: mocks.items, handoffs: [] }, error: null, refresh: mocks.refresh };
    }
    if (atom?.type === "runs") {
      return { data: { runs: mocks.runs }, error: null, refresh: mocks.refresh };
    }
    if (atom?.type === "tasks") {
      return { data: { tasks: mocks.tasks }, error: null, refresh: mocks.refresh };
    }
    return { data: null, error: null, refresh: mocks.refresh };
  },
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    botGet: () => ({ type: "botGet" }),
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
    scheduledTasksLive: () => ({ type: "tasks" }),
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
    handoffBotItem: { kind: "handoff", permissionAtom: () => Atom.make(true) },
    switchBotAgent: { kind: "switchAgent", permissionAtom: () => Atom.make(true) },
    upsertBot: { kind: "upsertBot", permissionAtom: () => Atom.make(true) },
    setScheduledTaskEnabled: { kind: "setTaskEnabled", permissionAtom: () => Atom.make(true) },
    runScheduledTaskNow: { kind: "runTaskNow", permissionAtom: () => Atom.make(true) },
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
      case "handoff":
        return mocks.handoff;
      case "switchAgent":
        return mocks.switchAgent;
      case "upsertBot":
        return mocks.upsertBot;
      case "setTaskEnabled":
        return mocks.setTaskEnabled;
      case "runTaskNow":
        return mocks.runTaskNow;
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

function render() {
  act(() =>
    root.render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <SettingsBotHomeRouteScreen route={{ params: { environmentId, botId } }} />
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

function buttons(label: string): HTMLButtonElement[] {
  return Array.from(container.querySelectorAll("button")).filter(
    (element) => element.textContent === label,
  );
}

function input(label: string): InputProps {
  const props = inputs.get(label);
  if (!props) throw new Error(`Missing input: ${label}`);
  return props;
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  root = createRoot(container);
  inputs.clear();
  mocks.send.mockReset();
  mocks.write.mockReset();
  mocks.itemUpsert.mockReset();
  mocks.handoff.mockReset();
  mocks.switchAgent.mockReset();
  mocks.upsertBot.mockReset();
  mocks.setTaskEnabled.mockReset();
  mocks.runTaskNow.mockReset();
  mocks.refresh.mockReset();
  mocks.selectDetail.mockReset();
  mocks.items = [];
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

    act(() => input("Soul (soul.md)").onChangeText("new soul"));
    await act(async () => buttons("Save")[0]!.click());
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

  it("sends a suggested reply and resumes the item before messaging the bot", async () => {
    const needsYou = item({});
    mocks.items = [needsYou];
    mocks.itemUpsert.mockResolvedValue(
      success({ item: { ...needsYou, status: "in_progress", waitingReason: undefined } }),
    );
    mocks.send.mockResolvedValue(success(sendResult));
    render();

    await act(async () => button("staging").click());
    expect(mocks.itemUpsert).toHaveBeenCalledWith({
      environmentId,
      input: expect.objectContaining({
        botId,
        id: needsYou.id,
        title: "Approve deploy",
        status: "in_progress",
        clientRequestId: expect.any(String),
      }),
    });
    expect(mocks.send).toHaveBeenCalledWith({
      environmentId,
      input: expect.objectContaining({ botId, text: "staging" }),
    });
    expect(mocks.send.mock.invocationCallOrder[0]!).toBeLessThan(
      mocks.itemUpsert.mock.invocationCallOrder[0]!,
    );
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

    await act(async () => button("Hand off to user").click());
    expect(mocks.handoff).toHaveBeenCalledWith({
      environmentId,
      input: { itemId: open.id, to: "user", clientRequestId: expect.any(String) },
    });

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

    expect(container.textContent).toContain("Morning triage");
    expect(container.textContent).toContain("Provider timed out");
    await act(async () => button("Pause").click());
    expect(mocks.setTaskEnabled).toHaveBeenCalledWith({
      environmentId,
      input: { id: "task-1", enabled: false },
    });
    await act(async () => button("Run now").click());
    expect(mocks.runTaskNow).toHaveBeenCalledWith({
      environmentId,
      input: { id: "task-1" },
    });
  });
});

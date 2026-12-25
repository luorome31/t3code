import { RegistryContext } from "@effect/atom-react";
import {
  BotId,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ScheduledTaskId,
  ThreadId,
  type Bot,
  type ScheduledTask,
} from "@t3tools/contracts";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

type InputProps = {
  readonly accessibilityLabel?: string;
  readonly value?: string;
  readonly onChangeText?: (value: string) => void;
};

const { Children, inputs, mocks } = vi.hoisted(() => ({
  Children: ({ children }: { readonly children?: ReactNode }) => children,
  inputs: new Map<string, InputProps>(),
  mocks: {
    goBack: vi.fn(),
    dispatch: vi.fn(),
    upsertBot: vi.fn(),
    deleteBot: vi.fn(),
    upsertScheduledTask: vi.fn(),
    confirm: vi.fn(),
    bot: null as Bot | null,
    tasks: [] as ScheduledTask[],
  },
}));

vi.mock("react-native", () => ({
  Image: () => null,
  useColorScheme: () => "light",
  Pressable: ({
    children,
    onPress,
    disabled,
    accessibilityLabel,
  }: {
    readonly children?: ReactNode;
    readonly onPress?: () => void;
    readonly disabled?: boolean;
    readonly accessibilityLabel?: string;
  }) => (
    <button
      type="button"
      aria-label={accessibilityLabel}
      disabled={Boolean(disabled)}
      onClick={onPress}
    >
      {children}
    </button>
  ),
  View: Children,
}));
vi.mock("react-native-svg", () => ({
  Svg: Children,
  Circle: () => null,
  Ellipse: () => null,
  Rect: () => null,
  Path: () => null,
}));
vi.mock("@react-navigation/native", () => ({
  StackActions: {
    replace: (name: string, params?: object) => ({ type: "REPLACE", name, params }),
    popToTop: () => ({ type: "POP_TO_TOP" }),
  },
  useNavigation: () => ({ goBack: mocks.goBack, dispatch: mocks.dispatch }),
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("../../components/ui/AppBar", () => ({
  AppBar: ({ title }: { readonly title: string }) => <h1>{title}</h1>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { readonly children?: ReactNode }) => <span>{children}</span>,
  AppTextInput: (props: InputProps) => {
    if (props.accessibilityLabel) inputs.set(props.accessibilityLabel, props);
    return <input aria-label={props.accessibilityLabel} value={props.value ?? ""} readOnly />;
  },
}));
vi.mock("../../components/ui/Button", () => ({
  Button: ({
    label,
    disabled,
    onPress,
  }: {
    readonly label: string;
    readonly disabled?: boolean;
    readonly onPress?: () => void;
  }) => (
    <button type="button" disabled={Boolean(disabled)} onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("../../components/ui/Dialog", () => ({
  confirm: (request: unknown) => mocks.confirm(request),
}));
vi.mock("../../components/ui/ListRow", () => ({
  ListRow: ({
    label,
    onPress,
    disabled,
  }: {
    readonly label: string;
    readonly onPress: () => void;
    readonly disabled?: boolean;
  }) => (
    <button type="button" disabled={Boolean(disabled)} onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("../../components/ui/Notice", () => ({
  Notice: ({ message }: { readonly message: string }) => <p role="alert">{message}</p>,
}));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: Children }));
vi.mock("../../components/ui/SegmentedControl", () => ({
  SegmentedControl: ({
    options,
    onSelect,
  }: {
    readonly options: ReadonlyArray<{ readonly value: string; readonly label: string }>;
    readonly onSelect: (value: string) => void;
  }) => (
    <div>
      {options.map((option) => (
        <button key={option.value} type="button" onClick={() => onSelect(option.value)}>
          {option.label}
        </button>
      ))}
    </div>
  ),
}));
vi.mock("../settings/components/SettingsSection", () => ({
  SettingsSection: ({
    title,
    children,
  }: {
    readonly title?: string;
    readonly children?: ReactNode;
  }) => (
    <section>
      {title ? <h2>{title}</h2> : null}
      {children}
    </section>
  ),
}));
vi.mock("../../lib/uuid", () => ({ uuidv4: () => "req-uuid" }));
vi.mock("../../state/session", () => ({ readEnvironmentScope: () => true }));
vi.mock("../../state/workspace", () => ({
  useWorkspaceEnvironments: () => [
    {
      environmentId: EnvironmentId.make("env-1"),
      environmentLabel: "MacBook",
      connectionState: "connected",
    },
  ],
}));
vi.mock("../../state/entities", () => ({
  useProjects: () => [
    {
      environmentId: EnvironmentId.make("env-1"),
      id: ProjectId.make("proj-1"),
      title: "Project Alpha",
      workspaceRoot: "/repo/alpha",
      archivedAt: null,
    },
    {
      environmentId: EnvironmentId.make("env-1"),
      id: ProjectId.make("proj-2"),
      title: "Project Beta",
      workspaceRoot: "/repo/beta",
      archivedAt: null,
    },
  ],
}));
vi.mock("@effect/atom-react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@effect/atom-react")>();
  return {
    ...actual,
    useAtomValue: (atom: unknown) => {
      const tagged = atom as { readonly type?: string } | null | undefined;
      if (tagged?.type === "providers") {
        return [
          {
            instanceId: ProviderInstanceId.make("codex"),
            displayName: "Codex",
            enabled: true,
            installed: true,
            auth: { status: "authenticated" },
            models: [{ slug: "gpt-5.4", name: "GPT-5.4" }],
          },
        ];
      }
      if (tagged?.type === "config") return { settings: { botsEnabled: true } };
      if (tagged?.type === "perm") return true;
      return [EnvironmentId.make("env-1")];
    },
  };
});
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (query: { readonly type?: string } | null) => {
    if (query?.type === "botGet") {
      return {
        data: mocks.bot ? { bot: mocks.bot, threads: [], soul: null, memory: null } : null,
        error: null,
        refresh: vi.fn(),
      };
    }
    if (query?.type === "scheduledTasksLive") {
      return { data: { tasks: mocks.tasks }, error: null, refresh: vi.fn() };
    }
    return { data: null, error: null, refresh: vi.fn() };
  },
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    configValueAtom: () => ({ type: "config" }),
    providersValueAtom: () => ({ type: "providers" }),
    botGet: () => ({ type: "botGet" }),
    scheduledTasksLive: () => ({ type: "scheduledTasksLive" }),
    upsertBot: { kind: "upsertBot", permissionAtom: () => ({ type: "perm" }) },
    deleteBot: { kind: "deleteBot", permissionAtom: () => ({ type: "perm" }) },
    upsertScheduledTask: { kind: "upsertScheduledTask" },
  },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: { readonly kind: string }) => {
    if (command.kind === "upsertBot") return mocks.upsertBot;
    if (command.kind === "deleteBot") return mocks.deleteBot;
    if (command.kind === "upsertScheduledTask") return mocks.upsertScheduledTask;
    return vi.fn();
  },
}));

import { appAtomRegistry } from "../../state/atom-registry";
import { BotEditorRouteScreen } from "./BotEditorRouteScreen";

const envId = EnvironmentId.make("env-1");
const botId = BotId.make("bot-1");
const projectA = ProjectId.make("proj-1");
const projectB = ProjectId.make("proj-2");
const selection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };

let container: HTMLDivElement;
let root: Root;

function render(params: { environmentId?: string; botId?: string }) {
  act(() =>
    root.render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <BotEditorRouteScreen route={{ params }} />
      </RegistryContext.Provider>,
    ),
  );
}

function button(label: string): HTMLButtonElement {
  const match = Array.from(container.querySelectorAll("button")).find(
    (element) => element.textContent === label || element.getAttribute("aria-label") === label,
  );
  if (!match) throw new Error(`Missing button: ${label}`);
  return match;
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  root = createRoot(container);
  inputs.clear();
  mocks.goBack.mockReset();
  mocks.dispatch.mockReset();
  mocks.upsertBot.mockReset();
  mocks.deleteBot.mockReset();
  mocks.upsertScheduledTask.mockReset();
  mocks.confirm.mockReset();
  mocks.bot = null;
  mocks.tasks = [];
});

afterEach(() => {
  act(() => root.unmount());
});

describe("BotEditorRouteScreen", () => {
  it("creates a bot with optional avatar, slug, and default steer follow-up", async () => {
    const createdBot: Bot = {
      id: botId,
      name: "Triage",
      purpose: "Watch CI",
      homeProjectId: projectA,
      modelSelection: selection,
      runtimeMode: "auto",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
      followUpPolicy: "steer",
      settings: { avatar: "🔍", slug: "triage" },
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    mocks.upsertBot.mockResolvedValue({ _tag: "Success", value: { bot: createdBot } });

    render({ environmentId: String(envId) });
    // More options is collapsed on create by default.
    expect(inputs.has("Bot slug")).toBe(false);
    act(() => {
      const moreBtn = Array.from(container.querySelectorAll("button")).find((element) =>
        element.textContent?.includes("More options"),
      );
      if (!moreBtn) throw new Error("Missing More options button");
      moreBtn.click();
    });
    act(() => {
      inputs.get("Bot name")?.onChangeText?.("Triage");
      inputs.get("Bot slug")?.onChangeText?.("triage");
      inputs.get("Bot avatar")?.onChangeText?.("🔍");
      inputs.get("Bot purpose")?.onChangeText?.("Watch CI");
    });

    await act(async () => button("Create bot").click());
    expect(mocks.upsertBot).toHaveBeenCalledWith({
      environmentId: envId,
      input: expect.objectContaining({
        name: "Triage",
        purpose: "Watch CI",
        homeProjectId: projectA,
        allProjects: false,
        managedProjectIds: null,
        followUpPolicy: "steer",
        settings: { avatar: "🔍", slug: "triage" },
      }),
    });
    expect(mocks.dispatch).toHaveBeenCalledWith({
      type: "REPLACE",
      name: "BotHome",
      params: { environmentId: String(envId), botId: String(botId) },
    });
  });

  it("creates an all-projects Butler bot and a multi-project bot", async () => {
    const createdBot: Bot = {
      id: botId,
      name: "Butler",
      purpose: "Watch all repos",
      homeProjectId: projectA,
      allProjects: true,
      modelSelection: selection,
      runtimeMode: "auto",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
      followUpPolicy: "steer",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    mocks.upsertBot.mockResolvedValue({ _tag: "Success", value: { bot: createdBot } });

    render({ environmentId: String(envId) });
    act(() => {
      inputs.get("Bot name")?.onChangeText?.("Butler");
      button("All projects (Butler)").click();
    });
    await act(async () => button("Create bot").click());
    expect(mocks.upsertBot).toHaveBeenCalledWith({
      environmentId: envId,
      input: expect.objectContaining({
        name: "Butler",
        homeProjectId: projectA,
        allProjects: true,
        managedProjectIds: null,
      }),
    });
  });

  it("prompts on automation impact before moving projects and supports keeping detached tasks", async () => {
    mocks.bot = {
      id: botId,
      name: "Triage",
      purpose: "",
      homeProjectId: projectA,
      modelSelection: selection,
      runtimeMode: "auto",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
      followUpPolicy: "steer",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    mocks.tasks = [
      {
        id: ScheduledTaskId.make("task-1"),
        title: "Morning digest",
        prompt: "Summarize PRs",
        enabled: true,
        schedule: { type: "interval", everyMs: 3_600_000 },
        projectId: projectA,
        botId,
        threadId: ThreadId.make("thread-1"),
        threadMode: "continue",
        sendMode: "queue",
        workspaceStrategy: { type: "root" },
        modelSelection: selection,
        runtimeMode: "auto",
        interactionMode: "default",
        createdBy: "user",
        creationSource: "mobile",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        nextRunAt: null,
        lastRunAt: null,
        lastRunStatus: "never",
        lastRunError: null,
        runCount: 0,
      },
    ];
    mocks.upsertScheduledTask.mockResolvedValue({ _tag: "Success", value: {} });
    mocks.upsertBot.mockResolvedValue({ _tag: "Success", value: { bot: mocks.bot } });

    render({ environmentId: String(envId), botId: String(botId) });
    act(() => button("Project Beta").click());
    act(() => button("Save changes").click());

    expect(container.textContent).toContain("Automation impact before moving");
    expect(container.textContent).toContain("Morning digest");
    expect(mocks.upsertBot).not.toHaveBeenCalled();

    await act(async () => button("Keep automations on Project Alpha as standalone tasks").click());
    expect(mocks.upsertScheduledTask).toHaveBeenCalledWith({
      environmentId: envId,
      input: expect.objectContaining({
        id: ScheduledTaskId.make("task-1"),
        botId: null,
        projectId: projectA,
      }),
    });
    expect(mocks.upsertBot).toHaveBeenCalledWith({
      environmentId: envId,
      input: expect.objectContaining({ id: botId, homeProjectId: projectB }),
    });
  });

  it("prompts on automation impact before deleting and detaches paused tasks when kept", async () => {
    mocks.bot = {
      id: botId,
      name: "Triage",
      purpose: "",
      homeProjectId: projectA,
      modelSelection: selection,
      runtimeMode: "auto",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
      followUpPolicy: "steer",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    mocks.tasks = [
      {
        id: ScheduledTaskId.make("task-1"),
        title: "Nightly audit",
        prompt: "Audit repo",
        enabled: true,
        schedule: { type: "interval", everyMs: 3_600_000 },
        projectId: projectA,
        botId,
        threadId: null,
        sendMode: "queue",
        workspaceStrategy: { type: "root" },
        modelSelection: selection,
        runtimeMode: "auto",
        interactionMode: "default",
        createdBy: "user",
        creationSource: "mobile",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        nextRunAt: null,
        lastRunAt: null,
        lastRunStatus: "never",
        lastRunError: null,
        runCount: 0,
      },
    ];
    mocks.upsertScheduledTask.mockResolvedValue({ _tag: "Success", value: {} });
    mocks.deleteBot.mockResolvedValue({ _tag: "Success", value: { botId } });

    render({ environmentId: String(envId), botId: String(botId) });
    act(() => button("Delete bot").click());

    expect(container.textContent).toContain("Automation impact before deleting");
    expect(container.textContent).toContain("Nightly audit");
    expect(mocks.deleteBot).not.toHaveBeenCalled();

    await act(async () => button("Keep automations as standalone paused tasks").click());
    expect(mocks.upsertScheduledTask).toHaveBeenCalledWith({
      environmentId: envId,
      input: expect.objectContaining({
        id: ScheduledTaskId.make("task-1"),
        botId: null,
        enabled: false,
      }),
    });
    expect(mocks.deleteBot).toHaveBeenCalledWith({
      environmentId: envId,
      input: { botId },
    });
  });
});

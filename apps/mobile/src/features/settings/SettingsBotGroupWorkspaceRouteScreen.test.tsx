import { RegistryContext } from "@effect/atom-react";
import {
  BotGroupId,
  BotGroupItemHandoffId,
  BotGroupItemId,
  BotGroupMessageId,
  BotGroupRoomId,
  BotId,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ScheduledTaskId,
  type Bot,
  type BotGroup,
  type BotGroupItem,
  type BotGroupItemHandoff,
  type BotGroupMember,
  type BotGroupMessage,
  type BotGroupRoom,
  type BotGroupRoomView,
  type ScheduledTask,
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

type ConfirmRequest = {
  readonly title?: string;
  readonly message?: string;
  readonly confirmText?: string;
};

type QueryRecord = {
  readonly type: string;
  readonly input: unknown;
};

const { Children, inputs, mocks } = vi.hoisted(() => ({
  Children: ({ children }: { readonly children?: ReactNode }) => children,
  inputs: new Map<string, InputProps>(),
  mocks: {
    navigate: vi.fn(),
    back: vi.fn(),
    acceptConfirm: true,
    confirmRequests: [] as ConfirmRequest[],
    queries: [] as QueryRecord[],
    requestCounter: 0,
    readScope: true,
    groupError: null as string | null,
    groupGet: null as unknown,
    messagesError: null as string | null,
    canAddMember: true,
    canRemoveMember: true,
    canUpsertRoom: true,
    canDeleteRoom: true,
    canSendMessage: true,
    canEditItem: true,
    canHandoffItem: true,
    canDeleteItem: true,
    canRunTask: true,
    canEditTask: true,
    canToggleTask: true,
    canDeleteTask: true,
    bots: [] as readonly Bot[],
    roomViews: [] as readonly BotGroupRoomView[],
    messagesByRoom: {} as Record<string, readonly BotGroupMessage[]>,
    items: [] as readonly BotGroupItem[],
    handoffs: [] as readonly BotGroupItemHandoff[],
    tasks: [] as readonly ScheduledTask[],
    timeZone: "UTC",
    filter: {
      availableTargets: [] as readonly {
        readonly environmentId: string;
        readonly label: string;
        readonly serverConfig: {
          readonly environment: {
            readonly capabilities: {
              readonly oneTimeSchedules: boolean;
              readonly scheduledTaskPrecheck?: boolean;
            };
          };
        };
      }[],
      selectedTargets: [] as readonly {
        readonly environmentId: string;
        readonly label: string;
        readonly serverConfig: {
          readonly environment: {
            readonly capabilities: {
              readonly oneTimeSchedules: boolean;
              readonly scheduledTaskPrecheck?: boolean;
            };
          };
        };
      }[],
      selectedProjectKey: null as string | null,
      projectGroups: [],
    },
    addMember: vi.fn(),
    removeMember: vi.fn(),
    upsertRoom: vi.fn(),
    deleteRoom: vi.fn(),
    sendMessage: vi.fn(),
    upsertItem: vi.fn(),
    deleteItem: vi.fn(),
    handoffItem: vi.fn(),
    replyItem: vi.fn(),
    setTaskEnabled: vi.fn(),
    runTaskNow: vi.fn(),
    deleteTask: vi.fn(),
    upsertTask: vi.fn(),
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
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ navigate: mocks.navigate, goBack: mocks.back }),
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { readonly children?: ReactNode }) => <span>{children}</span>,
  AppTextInput: (props: InputProps) => {
    inputs.set(props.accessibilityLabel, props);
    return null;
  },
}));
vi.mock("../../components/ui/Button", () => ({
  Button: ({
    label,
    accessibilityLabel,
    onPress,
    disabled,
    loading,
  }: {
    readonly label: string;
    readonly accessibilityLabel?: string;
    readonly onPress: () => void;
    readonly disabled?: boolean;
    readonly loading?: boolean;
  }) => (
    <button
      type="button"
      aria-label={accessibilityLabel}
      onClick={onPress}
      disabled={Boolean(disabled || loading)}
    >
      {label}
    </button>
  ),
}));
vi.mock("../../components/ui/Dialog", () => ({
  alert: vi.fn(),
  confirm: (request: {
    readonly title?: string;
    readonly message?: string;
    readonly confirmText?: string;
    readonly onConfirm: () => void;
  }) => {
    mocks.confirmRequests.push({
      title: request.title,
      message: request.message,
      confirmText: request.confirmText,
    });
    if (mocks.acceptConfirm) request.onConfirm();
  },
  prompt: vi.fn(),
  Host: () => null,
}));
vi.mock("../../components/ui/Notice", () => ({
  Notice: ({ message }: { readonly message: string }) => <div role="alert">{message}</div>,
}));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: Children }));
vi.mock("../layout/workspace/useSelectWorkspaceDetail", () => ({
  useSelectWorkspaceDetail: () => vi.fn(),
}));
vi.mock("../../components/ui/SegmentedControl", () => ({
  SegmentedControl: ({
    options,
    selected,
    onSelect,
  }: {
    readonly options: readonly { readonly value: string; readonly label: string }[];
    readonly selected: string;
    readonly onSelect: (value: string) => void;
  }) =>
    options.map((option) => (
      <button
        key={option.value}
        type="button"
        aria-pressed={selected === option.value}
        onClick={() => onSelect(option.value)}
      >
        {option.label}
      </button>
    )),
}));
vi.mock("./components/SettingsScreen", () => ({
  SettingsScreen: ({
    title,
    children,
  }: {
    readonly title?: string;
    readonly children?: ReactNode;
  }) => (
    <div>
      {title ? <h1>{title}</h1> : null}
      {children}
    </div>
  ),
}));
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
vi.mock("./components/SettingsSwitchRow", () => ({
  SettingsSwitchRow: ({
    label,
    value,
    onValueChange,
    disabled,
  }: {
    readonly label: string;
    readonly value: boolean | null;
    readonly onValueChange: (value: boolean) => void;
    readonly disabled?: boolean;
  }) => (
    <button
      type="button"
      aria-pressed={value === true}
      onClick={() => onValueChange(value !== true)}
      disabled={Boolean(disabled)}
    >
      {label}
    </button>
  ),
}));
vi.mock("./components/SettingsChoiceChip", () => ({
  SettingsChoiceChip: ({
    label,
    selected,
    disabled,
    onPress,
    accessibilityLabel,
  }: {
    readonly label: string;
    readonly selected: boolean;
    readonly disabled?: boolean;
    readonly onPress: () => void;
    readonly accessibilityLabel?: string;
  }) => (
    <button
      type="button"
      aria-label={accessibilityLabel ?? label}
      aria-pressed={selected}
      disabled={Boolean(disabled)}
      onClick={onPress}
    >
      {label}
    </button>
  ),
}));
vi.mock("./settings-environment-filter", () => ({
  useSettingsEnvironmentFilter: () => mocks.filter,
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (
    atom: {
      readonly type?: string;
      readonly input?: unknown;
    } | null,
  ) => {
    if (!atom?.type) return { data: null, error: null, refresh: vi.fn() };
    mocks.queries.push({
      type: atom.type,
      input: (atom as { readonly input?: unknown }).input,
    });
    if (atom.type === "groupGet") {
      return {
        data: mocks.groupError ? null : mocks.groupGet,
        error: mocks.groupError,
        refresh: vi.fn(),
      };
    }
    if (atom.type === "rooms")
      return { data: { rooms: mocks.roomViews }, error: null, refresh: vi.fn() };
    if (atom.type === "messages") {
      const input = atom.input as { readonly roomId: string };
      return {
        data: { messages: mocks.messagesByRoom[input.roomId] ?? [] },
        error: mocks.messagesError,
        refresh: vi.fn(),
      };
    }
    if (atom.type === "items") {
      return {
        data: { items: mocks.items, handoffs: mocks.handoffs },
        error: null,
        refresh: vi.fn(),
      };
    }
    if (atom.type === "tasks") {
      return {
        data: { tasks: mocks.tasks, timeZone: mocks.timeZone },
        error: null,
        refresh: vi.fn(),
      };
    }
    if (atom.type === "botsLive")
      return { data: { bots: mocks.bots }, error: null, refresh: vi.fn() };
    return { data: null, error: null, refresh: vi.fn() };
  },
}));
vi.mock("../../state/server", () => {
  const command = (kind: string, permission: () => boolean) => ({
    kind,
    permissionAtom: () => Atom.make(permission()),
  });
  return {
    serverEnvironment: {
      botsLive: ({
        environmentId,
        input,
      }: {
        readonly environmentId: string;
        readonly input: unknown;
      }) => ({
        type: "botsLive",
        environmentId,
        input,
      }),
      botsGroupGet: ({
        environmentId,
        input,
      }: {
        readonly environmentId: string;
        readonly input: unknown;
      }) => ({ type: "groupGet", environmentId, input }),
      botsGroupRoomsSubscribe: ({
        environmentId,
        input,
      }: {
        readonly environmentId: string;
        readonly input: unknown;
      }) => ({ type: "rooms", environmentId, input }),
      botsGroupMessagesSubscribe: ({
        environmentId,
        input,
      }: {
        readonly environmentId: string;
        readonly input: unknown;
      }) => ({ type: "messages", environmentId, input }),
      botsGroupItemsSubscribe: ({
        environmentId,
        input,
      }: {
        readonly environmentId: string;
        readonly input: unknown;
      }) => ({ type: "items", environmentId, input }),
      scheduledTasksLive: ({
        environmentId,
        input,
      }: {
        readonly environmentId: string;
        readonly input: unknown;
      }) => ({ type: "tasks", environmentId, input }),
      botsGroupUpsert: command("upsertGroup", () => mocks.canUpsertRoom),
      botsGroupMemberAdd: command("addMember", () => mocks.canAddMember),
      botsGroupMemberRemove: command("removeMember", () => mocks.canRemoveMember),
      botsGroupRoomUpsert: command("upsertRoom", () => mocks.canUpsertRoom),
      botsGroupRoomDelete: command("deleteRoom", () => mocks.canDeleteRoom),
      botsGroupMessageSend: command("sendMessage", () => mocks.canSendMessage),
      botsGroupItemUpsert: command("upsertItem", () => mocks.canEditItem),
      botsGroupItemHandoff: command("handoffItem", () => mocks.canHandoffItem),
      botsGroupItemReply: command("replyItem", () => mocks.canEditItem),
      botsGroupItemDelete: command("deleteItem", () => mocks.canDeleteItem),
      runScheduledTaskNow: command("runTaskNow", () => mocks.canRunTask),
      upsertScheduledTask: command("upsertTask", () => mocks.canEditTask),
      setScheduledTaskEnabled: command("setTaskEnabled", () => mocks.canToggleTask),
      deleteScheduledTask: command("deleteTask", () => mocks.canDeleteTask),
    },
  };
});
vi.mock("../../state/session", () => ({
  readEnvironmentScope: () => mocks.readScope,
  useEnvironmentScope: () => true,
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: { readonly kind?: string }) => {
    const handlers: Record<string, unknown> = {
      addMember: mocks.addMember,
      removeMember: mocks.removeMember,
      upsertRoom: mocks.upsertRoom,
      deleteRoom: mocks.deleteRoom,
      sendMessage: mocks.sendMessage,
      upsertItem: mocks.upsertItem,
      deleteItem: mocks.deleteItem,
      handoffItem: mocks.handoffItem,
      replyItem: mocks.replyItem,
      setTaskEnabled: mocks.setTaskEnabled,
      runTaskNow: mocks.runTaskNow,
      deleteTask: mocks.deleteTask,
      upsertTask: mocks.upsertTask,
    };
    return handlers[command.kind ?? ""] ?? vi.fn();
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
import { SettingsBotGroupWorkspaceRouteScreen } from "./SettingsBotGroupWorkspaceRouteScreen";
import {
  scheduledTaskEditorSessionAtom,
  startScheduledTaskEditor,
} from "./scheduled-task-editor-state";

const environmentId = EnvironmentId.make("environment-a");
const otherEnvironmentId = EnvironmentId.make("environment-b");
const groupId = BotGroupId.make("group-a");
const projectId = ProjectId.make("project-a");
const roomAId = BotGroupRoomId.make("room-a");
const roomBId = BotGroupRoomId.make("room-b");
const adaId = BotId.make("ada");
const graceId = BotId.make("grace");
const linId = BotId.make("lin");
const itemId = BotGroupItemId.make("item-a");
const taskId = ScheduledTaskId.make("task-a");

const bots: ReadonlyArray<Bot> = [
  {
    id: adaId,
    name: "Ada",
    purpose: "Coordinates releases",
    homeProjectId: projectId,
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    workspaceStrategy: { type: "root" },
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
  {
    id: graceId,
    name: "Grace",
    purpose: "Reviews changes",
    homeProjectId: projectId,
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    workspaceStrategy: { type: "root" },
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
  {
    id: linId,
    name: "Lin",
    purpose: "Watches CI",
    homeProjectId: projectId,
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    workspaceStrategy: { type: "root" },
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
];

const group: BotGroup = {
  id: groupId,
  name: "Launch",
  homeProjectId: projectId,
  memberBotIds: [adaId, graceId],
  settings: { mentionOnly: true, quietByDefault: false, followUpPolicy: "queue" },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const roomA: BotGroupRoom = {
  id: roomAId,
  groupId,
  name: "Launch room",
  settings: { followUpPolicy: "steer" },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const roomB: BotGroupRoom = {
  id: roomBId,
  groupId,
  name: "Triage",
  settings: {},
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const members: ReadonlyArray<BotGroupMember> = [
  { botId: adaId, name: "Ada", addedAt: "2026-01-01T00:00:00.000Z" },
  { botId: graceId, name: "Grace", addedAt: "2026-01-01T00:00:00.000Z" },
];

const roomViews: ReadonlyArray<BotGroupRoomView> = [
  {
    room: roomA,
    memberStates: [
      { botId: adaId, status: "running", updatedAt: "2026-01-01T00:00:01.000Z" },
      { botId: graceId, status: "idle", updatedAt: "2026-01-01T00:00:01.000Z" },
    ],
    items: [],
    handoffs: [],
    automations: [],
  },
  {
    room: roomB,
    memberStates: [],
    items: [],
    handoffs: [],
    automations: [],
  },
];

const waitingItem: BotGroupItem = {
  id: itemId,
  groupId,
  roomId: roomAId,
  title: "Ship release",
  body: "Cut the release candidate",
  status: "waiting",
  waitingReason: "Need approval",
  suggestedReplies: ["Approve", "Hold"],
  assignee: { kind: "bot", botId: adaId },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const itemHandoff: BotGroupItemHandoff = {
  id: BotGroupItemHandoffId.make("handoff-a"),
  itemId,
  groupId,
  from: { kind: "user" },
  to: { kind: "bot", botId: adaId },
  note: "Please own this",
  createdAt: "2026-01-01T00:00:00.000Z",
};

const task: ScheduledTask = {
  id: taskId,
  title: "Daily stand-up",
  prompt: "Summarize the room.",
  enabled: true,
  schedule: { type: "cron", expression: "0 9 * * 1-5", timeZone: "UTC" },
  projectId,
  botId: adaId,
  groupId,
  roomId: roomAId,
  threadId: null,
  sendMode: "queue",
  workspaceStrategy: { type: "root" },
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
  runtimeMode: "full-access",
  interactionMode: "default",
  createdBy: "user",
  creationSource: "mobile",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  nextRunAt: null,
  lastRunAt: null,
  lastRunStatus: "skipped",
  lastRunError: "Precheck exited 1",
  runCount: 1,
  precheck: { command: "npm test", timeoutMs: 5000, maxOutputBytes: 2048 },
};

const messageUser: BotGroupMessage = {
  id: BotGroupMessageId.make("message-user"),
  groupId,
  roomId: roomAId,
  senderKind: "user",
  text: "Waiting for update",
  mentionBotIds: [],
  targetBotIds: [],
  chainDepth: 0,
  createdAt: "2026-01-01T00:00:00.000Z",
};

const messageBot: BotGroupMessage = {
  id: BotGroupMessageId.make("message-bot"),
  groupId,
  roomId: roomAId,
  senderKind: "bot",
  senderBotId: graceId,
  text: "Reviewing changes",
  mentionBotIds: [],
  targetBotIds: [graceId],
  chainDepth: 0,
  createdAt: "2026-01-01T00:01:00.000Z",
};

function target(id: string, oneTimeSchedules = true, scheduledTaskPrecheck = true) {
  return {
    environmentId: id,
    label: id,
    serverConfig: {
      environment: { capabilities: { oneTimeSchedules, scheduledTaskPrecheck } },
    },
  };
}

let root: Root;
let container: HTMLDivElement;

function render() {
  act(() =>
    root.render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <SettingsBotGroupWorkspaceRouteScreen route={{ params: { environmentId, groupId } }} />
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

function input(label: string): InputProps {
  const props = inputs.get(label);
  if (!props) throw new Error(`Missing input: ${label}`);
  return props;
}

const failure = (cause: unknown) => ({ _tag: "Failure", cause });
const success = (value: unknown) => ({ _tag: "Success", value });

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  root = createRoot(container);
  inputs.clear();
  mocks.navigate.mockReset();
  mocks.back.mockReset();
  startScheduledTaskEditor(null);
  mocks.acceptConfirm = true;
  mocks.confirmRequests = [];
  mocks.queries = [];
  mocks.requestCounter = 0;
  mocks.readScope = true;
  mocks.groupError = null;
  mocks.groupGet = { group, members, rooms: [roomA, roomB] };
  mocks.messagesError = null;
  mocks.canAddMember = true;
  mocks.canRemoveMember = true;
  mocks.canUpsertRoom = true;
  mocks.canDeleteRoom = true;
  mocks.canSendMessage = true;
  mocks.canEditItem = true;
  mocks.canHandoffItem = true;
  mocks.canDeleteItem = true;
  mocks.canRunTask = true;
  mocks.canEditTask = true;
  mocks.canToggleTask = true;
  mocks.canDeleteTask = true;
  mocks.bots = bots;
  mocks.roomViews = roomViews;
  mocks.messagesByRoom = { [roomAId]: [messageUser, messageBot], [roomBId]: [] };
  mocks.items = [waitingItem];
  mocks.handoffs = [itemHandoff];
  mocks.tasks = [task];
  mocks.timeZone = "UTC";
  mocks.filter = {
    availableTargets: [target(environmentId), target(otherEnvironmentId)],
    selectedTargets: [target(environmentId)],
    selectedProjectKey: null,
    projectGroups: [],
  };
  for (const command of [
    mocks.addMember,
    mocks.removeMember,
    mocks.upsertRoom,
    mocks.deleteRoom,
    mocks.sendMessage,
    mocks.upsertItem,
    mocks.deleteItem,
    mocks.handoffItem,
    mocks.setTaskEnabled,
    mocks.runTaskNow,
    mocks.deleteTask,
    mocks.upsertTask,
  ]) {
    command.mockReset();
    command.mockResolvedValue(success({}));
  }
});

afterEach(() => {
  act(() => root.unmount());
});

describe("bot group workspace rooms and members", () => {
  it("shows group rooms, member states, and messages", () => {
    render();

    expect(container.textContent).toContain("Bot group · Launch");
    expect(container.textContent).toContain("2 members · 1 busy");
    expect(container.textContent).toContain("Follow-up: Steer");
    expect(container.textContent).toContain("Ada: Running");
    expect(container.textContent).toContain("Grace: Idle");
    expect(container.textContent).toContain("Waiting for update");
    expect(container.textContent).toContain("No bot triggered");
    expect(container.textContent).toContain("@Grace");
    expect(container.textContent).toContain("Reviewing changes");
    expect(container.textContent).toContain("Launch room");
    expect(container.textContent).toContain("Triage");
  });

  it("creates, renames, and deletes rooms with confirmation", async () => {
    mocks.upsertRoom.mockResolvedValueOnce(success({ room: { ...roomB, name: "Ops room" } }));
    render();

    act(() => button("New room").click());
    act(() => button("Create room").click());
    expect(container.textContent).toContain("Add a room name.");
    expect(mocks.upsertRoom).not.toHaveBeenCalled();
    act(() => input("Room name").onChangeText("Ops room"));
    act(() => button("Steer").click());
    await act(async () => button("Create room").click());
    expect(mocks.upsertRoom).toHaveBeenCalledWith({
      environmentId,
      input: {
        clientRequestId: "request-1",
        groupId,
        name: "Ops room",
        settings: { followUpPolicy: "steer" },
      },
    });

    act(() => button("Launch room").click());
    mocks.upsertRoom.mockResolvedValueOnce(success({ room: { ...roomA, name: "Launch HQ" } }));
    act(() => button("Edit room").click());
    expect(input("Room name").value).toBe("Launch room");
    act(() => input("Room name").onChangeText("Launch HQ"));
    await act(async () => button("Save room").click());
    expect(mocks.upsertRoom).toHaveBeenLastCalledWith({
      environmentId,
      input: {
        id: roomAId,
        groupId,
        name: "Launch HQ",
        settings: { followUpPolicy: "steer" },
      },
    });

    mocks.acceptConfirm = false;
    act(() => button("Delete room").click());
    expect(mocks.confirmRequests).toHaveLength(1);
    expect(mocks.confirmRequests[0]?.title).toBe('Delete room "Launch room"?');
    expect(mocks.confirmRequests[0]?.message).toContain("messages are deleted");
    expect(mocks.confirmRequests[0]?.message).toContain(
      "items in this room move to the whole group",
    );
    expect(mocks.deleteRoom).not.toHaveBeenCalled();

    mocks.acceptConfirm = true;
    await act(async () => button("Delete room").click());
    expect(mocks.deleteRoom).toHaveBeenCalledWith({
      environmentId,
      input: { roomId: roomAId },
    });
  });

  it("adds and removes members with duplicate-name validation and confirmation", async () => {
    render();

    act(() => button("Add member").click());
    await act(async () => button("Lin").click());
    expect(mocks.addMember).toHaveBeenCalledWith({
      environmentId,
      input: { groupId, botId: linId, clientRequestId: "request-1" },
    });

    mocks.bots = [{ ...bots[2]!, name: " ada " }];
    act(() => button("Add member").click());
    act(() => button(" ada ").click());
    expect(container.textContent).toContain(
      "Member names must be unique within a group. Rename one of the selected bots first.",
    );
    expect(mocks.addMember).toHaveBeenCalledTimes(1);

    mocks.acceptConfirm = false;
    act(() => button("Remove Ada").click());
    expect(mocks.confirmRequests).toHaveLength(1);
    expect(mocks.confirmRequests[0]?.title).toBe('Remove "Ada" from "Launch"?');
    expect(mocks.confirmRequests[0]?.message).toContain(
      "active runs in this group are interrupted",
    );
    expect(mocks.confirmRequests[0]?.message).toContain("items assigned to them move to you");
    expect(mocks.confirmRequests[0]?.message).toContain("group automations are paused");
    expect(mocks.removeMember).not.toHaveBeenCalled();

    mocks.acceptConfirm = true;
    await act(async () => button("Remove Ada").click());
    expect(mocks.removeMember).toHaveBeenCalledWith({
      environmentId,
      input: { groupId, botId: adaId },
    });
  });
});

describe("bot group workspace messages", () => {
  it("subscribes only while viewing a room and resets drafts and errors on room switch", async () => {
    render();

    const messageQueries = () => mocks.queries.filter((query) => query.type === "messages");
    expect(messageQueries().length).toBeGreaterThan(0);
    expect(messageQueries().every((query) => JSON.stringify(query.input).includes(roomAId))).toBe(
      true,
    );

    mocks.sendMessage.mockResolvedValueOnce(failure(new Error("Room locked")));
    act(() => input("Message this room").onChangeText("Check status"));
    await act(async () => button("Send message").click());
    expect(container.textContent).toContain("Room locked");
    expect(input("Message this room").value).toBe("Check status");

    act(() => button("Items").click());
    expect(container.textContent).toContain("New item");
    expect(mocks.queries.some((query) => query.type === "items")).toBe(true);
    mocks.queries = [];

    act(() => button("Automations").click());
    expect(mocks.queries.some((query) => query.type === "tasks")).toBe(true);
    expect(messageQueries()).toHaveLength(0);

    act(() => button("Room").click());
    expect(messageQueries().length).toBeGreaterThan(0);
    act(() => button("Triage").click());
    expect(input("Message this room").value).toBe("");
    expect(container.textContent).not.toContain("Room locked");
    expect(messageQueries().at(-1)?.input).toEqual({ roomId: roomBId, limit: 200 });
  });

  it("parses and merges mentions and keeps sending single-flight", async () => {
    render();

    act(() => input("Message this room").onChangeText("@Grace please review"));
    expect(container.textContent).toContain("Mentions: @Grace");
    act(() => button("@Ada").click());
    expect(container.textContent).toContain("Mentions: @Ada, @Grace");

    let resolveSend: (value: unknown) => void = () => {};
    const pending = new Promise((resolve) => {
      resolveSend = resolve;
    });
    const sentMessage: BotGroupMessage = {
      id: BotGroupMessageId.make("message-sent"),
      groupId,
      roomId: roomAId,
      senderKind: "user",
      text: "@Grace please review",
      mentionBotIds: [adaId, graceId],
      targetBotIds: [adaId, graceId],
      chainDepth: 0,
      createdAt: "2026-01-01T00:02:00.000Z",
    };
    mocks.messagesByRoom[roomAId] = [...mocks.messagesByRoom[roomAId]!, sentMessage];
    mocks.sendMessage.mockReturnValueOnce(pending);
    await act(async () => button("Send message").click());
    const sendingButton = button("Sending…");
    expect(sendingButton.disabled).toBe(true);
    act(() => sendingButton.click());
    expect(mocks.sendMessage).toHaveBeenCalledTimes(1);
    expect(mocks.sendMessage).toHaveBeenCalledWith({
      environmentId,
      input: {
        roomId: roomAId,
        text: "@Grace please review",
        mentionBotIds: [adaId, graceId],
        clientRequestId: "request-1",
      },
    });
    expect(input("Message this room").editable).toBe(false);

    await act(async () => {
      resolveSend(
        success({
          message: sentMessage,
          deliveries: [{ botId: graceId, status: "running", delivery: "started" }],
        }),
      );
      await Promise.resolve();
    });
    expect(input("Message this room").value).toBe("");
    expect(container.textContent).toContain("Grace: Started");
  });
});

describe("bot group workspace items", () => {
  it("lists waiting items and creates items with validation and waiting fields", async () => {
    render();
    act(() => button("Items").click());

    expect(container.textContent).toContain("Ship release");
    expect(container.textContent).toContain("Waiting · @Ada · Launch room");
    expect(container.textContent).toContain("Need approval");
    expect(container.textContent).toContain("Approve");
    expect(container.textContent).toContain("Handoff history");
    expect(container.textContent).toContain("Please own this");

    act(() => button("New item").click());
    act(() => button("Create item").click());
    expect(container.textContent).toContain("Add a title.");
    expect(mocks.upsertItem).not.toHaveBeenCalled();

    act(() => input("Item title").onChangeText("Fix CI"));
    act(() => input("Item notes").onChangeText("Look at logs"));
    act(() => button("Waiting").click());
    act(() => button("Create item").click());
    expect(container.textContent).toContain("Explain what this item is waiting for.");
    expect(mocks.upsertItem).not.toHaveBeenCalled();

    act(() => input("Waiting reason").onChangeText("Need logs"));
    act(() => input("Suggested replies").onChangeText("Retry\nSkip"));
    act(() => button("Grace").click());
    act(() => button("Whole group").click());
    await act(async () => button("Create item").click());
    expect(mocks.upsertItem).toHaveBeenCalledWith({
      environmentId,
      input: {
        clientRequestId: "request-1",
        groupId,
        title: "Fix CI",
        body: "Look at logs",
        status: "waiting",
        waitingReason: "Need logs",
        suggestedReplies: ["Retry", "Skip"],
        assignee: { kind: "bot", botId: graceId },
      },
    });
  });

  it("changes status, hands off with a note, and confirms destructive delete", async () => {
    render();
    act(() => button("Items").click());

    await act(async () => button("Mark in progress").click());
    expect(mocks.upsertItem).toHaveBeenLastCalledWith({
      environmentId,
      input: {
        id: itemId,
        groupId,
        roomId: roomAId,
        title: "Ship release",
        body: "Cut the release candidate",
        status: "in_progress",
        assignee: { kind: "bot", botId: adaId },
      },
    });

    act(() => button("Hand off item").click());
    act(() => button("You").click());
    act(() => input("Handoff note").onChangeText("Please review"));
    await act(async () => button("Hand off").click());
    expect(mocks.handoffItem).toHaveBeenCalledWith({
      environmentId,
      input: {
        itemId,
        to: { kind: "user" },
        note: "Please review",
        clientRequestId: "request-1",
      },
    });

    mocks.acceptConfirm = false;
    act(() => button("Delete").click());
    expect(mocks.confirmRequests).toHaveLength(1);
    expect(mocks.confirmRequests[0]?.title).toBe('Delete "Ship release"?');
    expect(mocks.confirmRequests[0]?.message).toBe(
      "This also deletes its handoff history and cannot be undone.",
    );
    expect(mocks.deleteItem).not.toHaveBeenCalled();

    mocks.acceptConfirm = true;
    await act(async () => button("Delete").click());
    expect(mocks.deleteItem).toHaveBeenCalledWith({ environmentId, input: { itemId } });
  });
});

describe("bot group workspace automations", () => {
  it("lists group-scoped automations and runs pause, run-now, and delete controls", async () => {
    render();
    act(() => button("Automations").click());

    const taskQuery = mocks.queries.find((query) => query.type === "tasks");
    expect(taskQuery?.input).toEqual({
      capabilities: SCHEDULED_TASK_CLIENT_CAPABILITIES,
      groupId,
    });
    expect(container.textContent).toContain("Daily stand-up");
    expect(container.textContent).toContain("Active · Skipped");
    expect(container.textContent).toContain("Cron 0 9 * * 1-5");
    expect(container.textContent).toContain("Precheck: npm test · timeout 5000 ms");
    expect(container.textContent).toContain("Precheck exited 1");
    expect(container.textContent).toContain("@Ada");

    await act(async () => button("Pause").click());
    expect(mocks.setTaskEnabled).toHaveBeenCalledWith({
      environmentId,
      input: { id: taskId, enabled: false, capabilities: SCHEDULED_TASK_CLIENT_CAPABILITIES },
    });

    await act(async () => button("Run now").click());
    expect(mocks.runTaskNow).toHaveBeenCalledWith({
      environmentId,
      input: { id: taskId, capabilities: SCHEDULED_TASK_CLIENT_CAPABILITIES },
    });

    mocks.acceptConfirm = false;
    act(() => button("Delete").click());
    expect(mocks.confirmRequests).toHaveLength(1);
    expect(mocks.confirmRequests[0]?.title).toBe('Delete "Daily stand-up"?');
    expect(mocks.confirmRequests[0]?.message).toBe("This cannot be undone.");
    expect(mocks.deleteTask).not.toHaveBeenCalled();

    mocks.deleteTask.mockResolvedValueOnce(failure(new Error("task locked")));
    mocks.acceptConfirm = true;
    await act(async () => button("Delete").click());
    expect(mocks.deleteTask).toHaveBeenCalledWith({ environmentId, input: { id: taskId } });
    expect(container.textContent).toContain("task locked");
  });

  it("creates an RRULE automation with room, timezone, and precheck", async () => {
    render();
    act(() => button("Automations").click());
    act(() => button("New automation").click());
    expect(button("Once")).toBeDefined();

    act(() => button("Create automation").click());
    expect(container.textContent).toContain("Add a title and prompt.");
    expect(mocks.upsertTask).not.toHaveBeenCalled();

    act(() => input("Automation title").onChangeText("Weekly review"));
    act(() => input("Automation prompt").onChangeText("Review open items"));
    act(() => button("Triage").click());
    act(() => button("RRULE").click());
    act(() => input("RRULE expression").onChangeText("FREQ=WEEKLY;BYDAY=MO,WE;BYHOUR=9"));
    act(() => input("Time zone").onChangeText("UTC"));
    act(() => button("Run a precheck command").click());
    act(() => input("Precheck command").onChangeText("npm test"));
    await act(async () => button("Create automation").click());

    expect(mocks.upsertTask).toHaveBeenCalledWith({
      environmentId,
      input: {
        title: "Weekly review",
        prompt: "Review open items",
        enabled: true,
        schedule: {
          type: "rrule",
          expression: "FREQ=WEEKLY;BYDAY=MO,WE;BYHOUR=9",
          timeZone: "UTC",
        },
        botId: adaId,
        groupId,
        roomId: roomBId,
        precheck: { command: "npm test" },
        capabilities: SCHEDULED_TASK_CLIENT_CAPABILITIES,
        creationSource: "mobile",
      },
    });
  });

  it("blocks saving a precheck automation on a legacy server", async () => {
    mocks.filter.availableTargets = [target(environmentId, true, false)];
    mocks.filter.selectedTargets = [target(environmentId, true, false)];
    render();
    act(() => button("Automations").click());
    act(() => button("Edit").click());
    expect(container.textContent).toContain(
      "Precheck commands need a newer server. Update this environment to use them.",
    );
    await act(async () => button("Save automation").click());
    expect(mocks.upsertTask).not.toHaveBeenCalled();
    expect(container.textContent).toContain(
      "This environment runs an older T3 Code. Update it to run precheck commands.",
    );
  });

  it("routes group webhook automations to the full editor while preserving group scope", () => {
    mocks.tasks = [
      {
        ...task,
        schedule: {
          type: "webhook",
          signature: null,
          maxDeliveryAgeMinutes: null,
          dedupe: {},
        },
      },
    ];
    render();
    act(() => button("Automations").click());
    expect(container.querySelector('button[aria-label="Run Daily stand-up now"]')).toBeNull();

    act(() => button("Edit Daily stand-up").click());
    expect(mocks.navigate).toHaveBeenCalledWith("SettingsScheduledTaskEdit");
    const session = appAtomRegistry.get(scheduledTaskEditorSessionAtom);
    expect(session?.current?.environmentId).toBe(environmentId);
    expect(session?.current?.environmentLabel).toBe(environmentId);
    expect(session?.current?.draft.task?.id).toBe(taskId);
    expect(session?.current?.draft.groupId).toBe(groupId);
    expect(session?.current?.draft.roomId).toBe(roomAId);
    expect(session?.current?.draft.botId).toBe(adaId);
  });

  it("edits an existing automation with its stored schedule and precheck", async () => {
    render();
    act(() => button("Automations").click());
    act(() => button("Edit").click());
    expect(input("Automation title").value).toBe("Daily stand-up");
    expect(input("Automation prompt").value).toBe("Summarize the room.");
    expect(input("Cron expression").value).toBe("0 9 * * 1-5");
    expect(input("Time zone").value).toBe("UTC");
    expect(input("Precheck command").value).toBe("npm test");

    act(() => input("Automation title").onChangeText("Weekday stand-up"));
    await act(async () => button("Save automation").click());
    expect(mocks.upsertTask).toHaveBeenCalledWith({
      environmentId,
      input: {
        id: taskId,
        requireExisting: true,
        title: "Weekday stand-up",
        prompt: "Summarize the room.",
        enabled: true,
        schedule: { type: "cron", expression: "0 9 * * 1-5", timeZone: "UTC" },
        botId: adaId,
        groupId,
        roomId: roomAId,
        precheck: { command: "npm test", timeoutMs: 5000, maxOutputBytes: 2048 },
        capabilities: SCHEDULED_TASK_CLIENT_CAPABILITIES,
        creationSource: "mobile",
      },
    });
  });
});

describe("bot group workspace states", () => {
  it("labels repeated row actions with the room, item, and task context", () => {
    render();

    expect(button("Edit Launch room")).toBeDefined();
    expect(button("Delete Launch room")).toBeDefined();
    expect(button("Remove Ada")).toBeDefined();

    act(() => button("Items").click());
    expect(button("Edit Ship release")).toBeDefined();
    expect(button("Mark Ship release in progress")).toBeDefined();
    expect(button("Close Ship release")).toBeDefined();
    expect(button("Hand off Ship release")).toBeDefined();
    expect(button("Delete Ship release")).toBeDefined();

    act(() => button("Automations").click());
    expect(button("Pause Daily stand-up")).toBeDefined();
    expect(button("Run Daily stand-up now")).toBeDefined();
    expect(button("Edit Daily stand-up")).toBeDefined();
    expect(button("Delete Daily stand-up")).toBeDefined();
  });

  it("respects read-only permissions across workspace tabs", () => {
    mocks.canAddMember = false;
    mocks.canRemoveMember = false;
    mocks.canUpsertRoom = false;
    mocks.canDeleteRoom = false;
    mocks.canSendMessage = false;
    mocks.canEditItem = false;
    mocks.canHandoffItem = false;
    mocks.canDeleteItem = false;
    mocks.canRunTask = false;
    mocks.canEditTask = false;
    mocks.canToggleTask = false;
    mocks.canDeleteTask = false;
    render();

    expect(button("Add member").disabled).toBe(true);
    expect(button("Remove Ada").disabled).toBe(true);
    expect(button("New room").disabled).toBe(true);
    expect(button("Edit room").disabled).toBe(true);
    expect(button("Delete room").disabled).toBe(true);
    expect(container.textContent).toContain(
      "You don't have permission to send messages in this group.",
    );
    expect(input("Message this room").editable).toBe(false);

    act(() => button("Items").click());
    expect(container.textContent).toContain(
      "You don't have permission to edit items in this group.",
    );
    expect(button("New item").disabled).toBe(true);
    expect(button("Edit").disabled).toBe(true);
    expect(button("Delete").disabled).toBe(true);

    act(() => button("Automations").click());
    expect(container.textContent).toContain(
      "You don't have permission to manage group automations.",
    );
    expect(button("New automation").disabled).toBe(true);
    expect(button("Pause").disabled).toBe(true);
    expect(button("Run now").disabled).toBe(true);
    expect(button("Delete").disabled).toBe(true);
  });

  it("shows a disconnected environment state when the filter no longer includes the environment", () => {
    mocks.filter = {
      ...mocks.filter,
      availableTargets: [target(otherEnvironmentId)],
      selectedTargets: [target(otherEnvironmentId)],
    };
    render();
    expect(container.textContent).toContain(
      "This environment is disconnected. Reconnect to view this group.",
    );
  });
});

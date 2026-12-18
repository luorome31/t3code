import { RegistryContext } from "@effect/atom-react";
import {
  BotGroupId,
  BotId,
  BotGroupRoomId,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  type Bot,
  type BotGroup,
  type BotGroupMember,
  type BotGroupRoom,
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

type ConfirmRequest = {
  readonly title?: string;
  readonly message?: string;
  readonly confirmText?: string;
};

const { Children, inputs, mocks } = vi.hoisted(() => ({
  Children: ({ children }: { readonly children?: ReactNode }) => children,
  inputs: new Map<string, InputProps>(),
  mocks: {
    navigate: vi.fn(),
    back: vi.fn(),
    acceptConfirm: true,
    confirmRequests: [] as ConfirmRequest[],
    upsertGroup: vi.fn(),
    deleteGroup: vi.fn(),
    canUpsert: true,
    canDelete: true,
    groups: [] as readonly unknown[],
    bots: [] as readonly unknown[],
    groupGet: null as unknown,
    groupGetError: null as string | null,
    projects: [] as readonly {
      readonly environmentId: string;
      readonly id: string;
      readonly title: string;
      readonly pinnedAt?: string | null;
      readonly archivedAt?: string | null;
    }[],
    filter: {
      availableTargets: [] as readonly {
        readonly environmentId: string;
        readonly label: string;
        readonly serverConfig: {
          readonly environment: { readonly capabilities: { readonly oneTimeSchedules: boolean } };
        };
      }[],
      selectedTargets: [] as readonly {
        readonly environmentId: string;
        readonly label: string;
        readonly serverConfig: {
          readonly environment: { readonly capabilities: { readonly oneTimeSchedules: boolean } };
        };
      }[],
      selectedProjectKey: null as string | null,
      projectGroups: [] as readonly {
        readonly key: string;
        readonly members: readonly {
          readonly project: { readonly environmentId: string; readonly id: string };
        }[];
      }[],
    },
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
vi.mock("../../components/ui/Notice", () => ({
  Notice: ({ message }: { readonly message: string }) => <div role="alert">{message}</div>,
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
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: Children }));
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
vi.mock("./components/SettingsEnvironmentFilterHeader", () => ({
  useSettingsEnvironmentMenu: () => ({
    title: "Filter",
    icon: "line.3.horizontal.decrease",
    items: [],
  }),
}));
vi.mock("./settings-environment-filter", () => ({
  useSettingsEnvironmentFilter: () => mocks.filter,
}));
vi.mock("../../state/entities", () => ({
  useProjects: () => mocks.projects,
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (
    atom: {
      readonly type?: string;
      readonly groupId?: string;
    } | null,
  ) => {
    if (atom?.type === "groups") {
      return { data: { groups: mocks.groups }, error: null, refresh: vi.fn() };
    }
    if (atom?.type === "botsLive") {
      return { data: { bots: mocks.bots }, error: null, refresh: vi.fn() };
    }
    if (atom?.type === "groupGet") {
      return { data: mocks.groupGet, error: mocks.groupGetError, refresh: vi.fn() };
    }
    return { data: null, error: null, refresh: vi.fn() };
  },
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    botsLive: ({ environmentId }: { readonly environmentId: string }) => ({
      type: "botsLive",
      environmentId,
    }),
    botsGroupsSubscribe: ({ environmentId }: { readonly environmentId: string }) => ({
      type: "groups",
      environmentId,
    }),
    botsGroupGet: ({
      environmentId,
      input,
    }: {
      readonly environmentId: string;
      readonly input: { readonly groupId: string };
    }) => ({ type: "groupGet", environmentId, groupId: input.groupId }),
    botsGroupUpsert: {
      kind: "groupUpsert",
      permissionAtom: () => Atom.make(mocks.canUpsert),
    },
    botsGroupDelete: {
      kind: "groupDelete",
      permissionAtom: () => Atom.make(mocks.canDelete),
    },
  },
}));
vi.mock("../../state/session", () => ({
  readEnvironmentScope: () => true,
  useEnvironmentScope: () => true,
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: { readonly kind?: string }) => {
    if (command.kind === "groupUpsert") return mocks.upsertGroup;
    if (command.kind === "groupDelete") return mocks.deleteGroup;
    return vi.fn();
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
import {
  SettingsBotGroupEditRouteScreen,
  SettingsBotGroupsRouteScreen,
} from "./SettingsBotGroupsRouteScreen";

const environmentId = EnvironmentId.make("environment-a");
const otherEnvironmentId = EnvironmentId.make("environment-b");
const groupId = BotGroupId.make("group-a");
const otherGroupId = BotGroupId.make("group-b");
const projectId = ProjectId.make("project-a");
const otherProjectId = ProjectId.make("project-b");
const roomId = BotGroupRoomId.make("room-a");

const bots: ReadonlyArray<Bot> = [
  {
    id: BotId.make("ada"),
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
    id: BotId.make("grace"),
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
    id: BotId.make("lin"),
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

const launchGroup: BotGroup = {
  id: groupId,
  name: "Launch",
  homeProjectId: projectId,
  memberBotIds: [BotId.make("ada"), BotId.make("grace")],
  settings: { mentionOnly: true, quietByDefault: false, followUpPolicy: "queue" },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const otherGroup: BotGroup = {
  id: otherGroupId,
  name: "Other crew",
  homeProjectId: otherProjectId,
  memberBotIds: [BotId.make("lin")],
  settings: { mentionOnly: false, quietByDefault: true },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const room: BotGroupRoom = {
  id: roomId,
  groupId,
  name: "Launch room",
  settings: { followUpPolicy: "steer" },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const members: ReadonlyArray<BotGroupMember> = [
  { botId: BotId.make("ada"), name: "Ada", addedAt: "2026-01-01T00:00:00.000Z" },
  { botId: BotId.make("grace"), name: "Grace", addedAt: "2026-01-01T00:00:00.000Z" },
];

const groupGet = { group: launchGroup, members, rooms: [room] };

function target(id: string, label: string) {
  return {
    environmentId: id,
    label,
    serverConfig: {
      environment: { capabilities: { oneTimeSchedules: true } },
    },
  };
}

let root: Root;
let container: HTMLDivElement;

function render(element: ReactNode) {
  act(() =>
    root.render(
      <RegistryContext.Provider value={appAtomRegistry}>{element}</RegistryContext.Provider>,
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
  mocks.upsertGroup.mockReset();
  mocks.deleteGroup.mockReset();
  mocks.acceptConfirm = true;
  mocks.confirmRequests = [];
  mocks.canUpsert = true;
  mocks.canDelete = true;
  mocks.groups = [launchGroup, otherGroup];
  mocks.bots = bots;
  mocks.groupGet = groupGet;
  mocks.groupGetError = null;
  mocks.projects = [
    {
      environmentId: environmentId,
      id: projectId,
      title: "Alpha",
      pinnedAt: "2026-01-01T00:00:00.000Z",
    },
    { environmentId: environmentId, id: otherProjectId, title: "Beta" },
    { environmentId: otherEnvironmentId, id: "project-c", title: "Gamma" },
  ];
  mocks.filter = {
    availableTargets: [
      target(environmentId, "Environment A"),
      target(otherEnvironmentId, "Environment B"),
    ],
    selectedTargets: [target(environmentId, "Environment A")],
    selectedProjectKey: null,
    projectGroups: [],
  };
});

afterEach(() => {
  act(() => root.unmount());
});

describe("bot groups list", () => {
  it("respects environment and project filters and summarizes group settings", () => {
    mocks.filter = {
      ...mocks.filter,
      selectedProjectKey: "project-a",
      projectGroups: [
        {
          key: "project-a",
          members: [{ project: { environmentId: environmentId, id: projectId } }],
        },
      ],
    };
    render(<SettingsBotGroupsRouteScreen />);

    expect(container.textContent).toContain("Environment A");
    expect(container.textContent).not.toContain("Environment B");
    expect(container.textContent).toContain("Launch");
    expect(container.textContent).toContain("Members: Ada, Grace");
    expect(container.textContent).toContain("Home: Alpha");
    expect(container.textContent).toContain("2 members");
    expect(container.textContent).toContain("Follow-up: Queue");
    expect(container.textContent).toContain("Mention only");
    expect(container.textContent).not.toContain("Quiet by default");
    expect(container.textContent).not.toContain("Other crew");

    mocks.filter = {
      ...mocks.filter,
      selectedProjectKey: "project-b",
      projectGroups: [
        {
          key: "project-b",
          members: [{ project: { environmentId: environmentId, id: otherProjectId } }],
        },
      ],
    };
    render(<SettingsBotGroupsRouteScreen />);
    expect(container.textContent).not.toContain("Launch");
    expect(container.textContent).toContain("Other crew");
    expect(container.textContent).toContain("Quiet by default");
  });

  it("navigates to open, edit, and new group screens", () => {
    render(<SettingsBotGroupsRouteScreen />);

    expect(button("Open Launch")).toBeDefined();
    expect(button("Edit Launch")).toBeDefined();
    expect(button("Delete Launch")).toBeDefined();
    act(() => button("Open Launch").click());
    expect(mocks.navigate).toHaveBeenCalledWith("SettingsBotGroupWorkspace", {
      environmentId: "environment-a",
      groupId: "group-a",
    });
    act(() => button("Edit Launch").click());
    expect(mocks.navigate).toHaveBeenCalledWith("SettingsBotGroupEdit", {
      environmentId: "environment-a",
      groupId: "group-a",
    });
    act(() => button("New group").click());
    expect(mocks.navigate).toHaveBeenCalledWith("SettingsBotGroupEdit", {
      environmentId: "environment-a",
    });
  });

  it("confirms destructive delete with effects and respects cancel and failures", async () => {
    render(<SettingsBotGroupsRouteScreen />);
    mocks.acceptConfirm = false;
    act(() => button("Delete").click());
    expect(mocks.confirmRequests).toHaveLength(1);
    expect(mocks.confirmRequests[0]?.title).toBe('Delete "Launch"?');
    expect(mocks.confirmRequests[0]?.message).toContain("active runs are interrupted");
    expect(mocks.confirmRequests[0]?.message).toContain("rooms");
    expect(mocks.confirmRequests[0]?.message).toContain("messages");
    expect(mocks.confirmRequests[0]?.message).toContain("group automations are deleted");
    expect(mocks.deleteGroup).not.toHaveBeenCalled();

    mocks.acceptConfirm = true;
    mocks.deleteGroup.mockResolvedValueOnce(success({ groupId }));
    await act(async () => button("Delete").click());
    expect(mocks.deleteGroup).toHaveBeenCalledWith({
      environmentId: "environment-a",
      input: { groupId },
    });

    mocks.deleteGroup.mockResolvedValueOnce(failure(new Error("group locked")));
    await act(async () => button("Delete").click());
    expect(container.textContent).toContain("group locked");
  });

  it("disables management controls without permission", () => {
    mocks.canUpsert = false;
    mocks.canDelete = false;
    render(<SettingsBotGroupsRouteScreen />);

    expect(button("New group").disabled).toBe(true);
    expect(button("Edit").disabled).toBe(true);
    expect(button("Delete").disabled).toBe(true);
  });
});

describe("bot group editor", () => {
  it("creates a group with settings and selected members", async () => {
    mocks.upsertGroup.mockResolvedValueOnce(success({ group: launchGroup }));
    render(<SettingsBotGroupEditRouteScreen route={{ params: { environmentId } }} />);

    act(() => input("Group name").onChangeText("Ops crew"));
    act(() => button("Ada").click());
    act(() => button("Grace").click());
    act(() => button("Only respond to mentions").click());
    act(() => button("Quiet by default").click());
    act(() => button("Steer").click());
    await act(async () => button("Create group").click());

    expect(mocks.upsertGroup).toHaveBeenCalledWith({
      environmentId,
      input: {
        clientRequestId: "request-1",
        name: "Ops crew",
        homeProjectId: projectId,
        memberBotIds: [BotId.make("ada"), BotId.make("grace")],
        settings: { mentionOnly: false, quietByDefault: false, followUpPolicy: "steer" },
      },
    });
    expect(mocks.back).toHaveBeenCalled();
  });

  it("validates required fields and duplicate member names", () => {
    mocks.bots = [
      bots[0]!,
      {
        ...bots[1]!,
        name: " ada ",
      },
    ];
    render(<SettingsBotGroupEditRouteScreen route={{ params: { environmentId } }} />);

    act(() => button("Create group").click());
    expect(container.textContent).toContain("Add a group name.");
    expect(mocks.upsertGroup).not.toHaveBeenCalled();

    act(() => input("Group name").onChangeText("Ops crew"));
    act(() => button("Ada").click());
    act(() => button(" ada ").click());
    expect(container.textContent).toContain(
      "Member names must be unique within a group. Rename one of the selected bots first.",
    );
    act(() => button("Create group").click());
    expect(mocks.upsertGroup).not.toHaveBeenCalled();
  });

  it("confirms member removals before saving edits", async () => {
    mocks.upsertGroup.mockResolvedValue(success({ group: launchGroup }));
    render(<SettingsBotGroupEditRouteScreen route={{ params: { environmentId, groupId } }} />);

    expect(input("Group name").value).toBe("Launch");
    act(() => button("Grace").click());
    mocks.acceptConfirm = false;
    act(() => button("Save group").click());
    expect(mocks.confirmRequests).toHaveLength(1);
    expect(mocks.confirmRequests[0]?.title).toBe('Remove Grace from "Launch"?');
    expect(mocks.confirmRequests[0]?.message).toContain(
      "active runs in this group are interrupted",
    );
    expect(mocks.confirmRequests[0]?.message).toContain("items assigned to them move to you");
    expect(mocks.confirmRequests[0]?.message).toContain("group automations are paused");
    expect(mocks.upsertGroup).not.toHaveBeenCalled();

    mocks.acceptConfirm = true;
    await act(async () => button("Save group").click());
    expect(mocks.upsertGroup).toHaveBeenCalledWith({
      environmentId,
      input: {
        id: groupId,
        name: "Launch",
        homeProjectId: projectId,
        memberBotIds: [BotId.make("ada")],
        settings: { mentionOnly: true, quietByDefault: false, followUpPolicy: "queue" },
      },
    });
    expect(mocks.back).toHaveBeenCalled();
  });

  it("displays backend errors", async () => {
    mocks.upsertGroup.mockResolvedValueOnce(failure(new Error("group name already used")));
    render(<SettingsBotGroupEditRouteScreen route={{ params: { environmentId } }} />);
    act(() => input("Group name").onChangeText("Ops crew"));
    await act(async () => button("Create group").click());
    expect(container.textContent).toContain("group name already used");
  });

  it("respects read-only permissions", () => {
    mocks.canUpsert = false;
    render(<SettingsBotGroupEditRouteScreen route={{ params: { environmentId } }} />);
    expect(container.textContent).toContain("You don't have permission to manage bot groups.");
    expect(button("Create group").disabled).toBe(true);
  });
});

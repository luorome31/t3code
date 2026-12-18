import * as Effect from "effect/Effect";
import {
  BotGroupId,
  BotGroupItemId,
  BotGroupMessageId,
  BotGroupRoomId,
  BotId,
  DEFAULT_UNIFIED_SETTINGS,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  type Bot,
  type BotGroup,
  type BotGroupItem,
  type BotGroupMember,
  type BotGroupMessage,
  type BotGroupRoomView,
  type BotGroupUpsertInput,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { BOT_RIGHT_PANEL_DEFAULT_WIDTH_PX, useBotRightPanelStore } from "../../botRightPanelStore";
import type { BotGroupHomeSearch } from "../../botRoutes";
import { ConfirmDialogHost } from "../ConfirmDialogHost";
import { SidebarProvider } from "../ui/sidebar";
import { BotGroupHomePage } from "./BotGroupHomePage";

const environmentId = EnvironmentId.make("laptop");
const projectId = ProjectId.make("project");
const groupId = BotGroupId.make("launch-crew");
const alphaId = BotId.make("alpha");
const betaId = BotId.make("beta");
const generalRoomId = BotGroupRoomId.make("room-general");
const triageRoomId = BotGroupRoomId.make("room-triage");
const itemId = BotGroupItemId.make("group-item-1");

const alphaBot: Bot = {
  id: alphaId,
  name: "Alpha",
  slug: "alpha-rev",
  purpose: "Review PRs",
  homeProjectId: projectId,
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
  runtimeMode: "full-access",
  interactionMode: "default",
  workspaceStrategy: { type: "root" },
  createdAt: "2026-09-17T00:00:00.000Z",
  updatedAt: "2026-09-17T00:00:00.000Z",
};

const betaBot: Bot = {
  id: betaId,
  name: "Beta",
  slug: "beta-ops",
  purpose: "Watch deploys",
  homeProjectId: projectId,
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
  runtimeMode: "full-access",
  interactionMode: "default",
  workspaceStrategy: { type: "root" },
  createdAt: "2026-09-17T00:00:00.000Z",
  updatedAt: "2026-09-17T00:00:00.000Z",
};

const defaultMembers: ReadonlyArray<BotGroupMember> = [
  {
    botId: alphaId,
    name: "Alpha",
    slug: "alpha-rev",
    addedAt: "2026-09-17T00:00:00.000Z",
  },
  {
    botId: betaId,
    name: "Beta",
    slug: "beta-ops",
    addedAt: "2026-09-17T00:00:00.000Z",
  },
];

const defaultGroup: BotGroup = {
  id: groupId,
  name: "Launch Crew",
  homeProjectId: projectId,
  memberBotIds: [alphaId, betaId],
  settings: {
    mentionOnly: true,
    quietByDefault: false,
  },
  createdAt: "2026-09-17T00:00:00.000Z",
  updatedAt: "2026-09-17T00:00:00.000Z",
};

const defaultRoomViews: ReadonlyArray<BotGroupRoomView> = [
  {
    room: {
      id: generalRoomId,
      groupId,
      name: "General",
      settings: {},
      createdAt: "2026-09-17T00:00:00.000Z",
      updatedAt: "2026-09-17T00:00:00.000Z",
    },
    memberStates: [
      { botId: alphaId, status: "idle" },
      { botId: betaId, status: "idle" },
    ],
    items: [],
    handoffs: [],
    automations: [],
  },
  {
    room: {
      id: triageRoomId,
      groupId,
      name: "Triage",
      settings: {},
      createdAt: "2026-09-17T00:01:00.000Z",
      updatedAt: "2026-09-17T00:01:00.000Z",
    },
    memberStates: [
      { botId: alphaId, status: "running" },
      { botId: betaId, status: "idle" },
    ],
    items: [],
    handoffs: [],
    automations: [],
  },
];

const defaultItem: BotGroupItem = {
  id: itemId,
  groupId,
  roomId: generalRoomId,
  title: "Approve production deploy",
  body: "All staging checks passed.",
  status: "needs_you",
  waitingReason: "Waiting for deploy sign-off",
  suggestedReplies: ["Ship it"],
  assignee: { kind: "user" },
  createdAt: "2026-09-17T01:00:00.000Z",
  updatedAt: "2026-09-17T01:00:00.000Z",
};

const state = {
  routeSearch: {} as BotGroupHomeSearch,
  group: defaultGroup as BotGroup,
  members: defaultMembers as ReadonlyArray<BotGroupMember>,
  bots: [alphaBot, betaBot] as ReadonlyArray<Bot>,
  roomViews: defaultRoomViews as ReadonlyArray<BotGroupRoomView>,
  messagesByRoom: {
    [generalRoomId]: [
      {
        id: BotGroupMessageId.make("msg-general-1"),
        groupId,
        roomId: generalRoomId,
        senderKind: "bot",
        senderBotId: alphaId,
        text: "Welcome to General room.",
        mentionBotIds: [],
        targetBotIds: [],
        chainDepth: 0,
        createdAt: "2026-09-17T01:00:00.000Z",
      },
    ],
    [triageRoomId]: [
      {
        id: BotGroupMessageId.make("msg-triage-1"),
        groupId,
        roomId: triageRoomId,
        senderKind: "bot",
        senderBotId: betaId,
        text: "Triage queue has 2 items.",
        mentionBotIds: [],
        targetBotIds: [],
        chainDepth: 0,
        createdAt: "2026-09-17T01:05:00.000Z",
      },
    ],
  } as Record<string, ReadonlyArray<BotGroupMessage>>,
  items: [defaultItem] as ReadonlyArray<BotGroupItem>,
  upsertGroup:
    vi.fn<
      (
        _context: unknown,
        payload: { readonly input: BotGroupUpsertInput },
      ) => Effect.Effect<unknown>
    >(),
  navigate: vi.fn(),
  queryVersion: 0,
  queryListeners: new Set<() => void>(),
};

function notifyQueryChange() {
  state.queryVersion += 1;
  for (const listener of state.queryListeners) listener();
}

function setup(initialSearch: BotGroupHomeSearch = {}) {
  useBotRightPanelStore.setState({
    open: true,
    widthPx: BOT_RIGHT_PANEL_DEFAULT_WIDTH_PX,
    byBotKey: {},
    byGroupKey: {},
  });
  state.routeSearch = initialSearch;
  state.group = defaultGroup;
  state.members = defaultMembers;
  state.bots = [alphaBot, betaBot];
  state.roomViews = defaultRoomViews;
  state.items = [defaultItem];
  state.queryVersion = 0;
  state.queryListeners.clear();
  state.navigate.mockReset();
  state.upsertGroup.mockReset().mockImplementation((_context, payload) => {
    const input = payload.input;
    state.group = {
      ...state.group,
      name: input.name,
      ...(input.mainRoomId === null
        ? {}
        : input.mainRoomId !== undefined
          ? { mainRoomId: input.mainRoomId }
          : state.group.mainRoomId !== undefined
            ? { mainRoomId: state.group.mainRoomId }
            : {}),
      settings: {
        mentionOnly: input.settings?.mentionOnly ?? state.group.settings.mentionOnly,
        quietByDefault: input.settings?.quietByDefault ?? state.group.settings.quietByDefault,
        ...(input.settings?.followUpPolicy === null
          ? {}
          : input.settings?.followUpPolicy !== undefined
            ? { followUpPolicy: input.settings.followUpPolicy }
            : state.group.settings.followUpPolicy !== undefined
              ? { followUpPolicy: state.group.settings.followUpPolicy }
              : {}),
      },
    };
    notifyQueryChange();
    return Effect.succeed({ group: state.group });
  });
}

vi.mock("@tanstack/react-router", async (original) => {
  const actual = await original<typeof import("@tanstack/react-router")>();
  const { createElement } = await import("react");
  return {
    ...actual,
    useParams: () => ({ environmentId, groupId }),
    useSearch: () => state.routeSearch,
    useNavigate: () => state.navigate,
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

vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  useEnvironment: () =>
    ({
      environmentId,
      label: "Laptop",
      connection: { phase: "connected" },
      serverConfig: {
        environment: { platform: "linux", capabilities: {} },
      },
    }) as never,
  useEnvironments: () =>
    ({
      environments: [
        {
          environmentId,
          label: "Laptop",
          connection: { phase: "connected" },
          serverConfig: {
            environment: { platform: "linux", capabilities: {} },
          },
        },
      ],
    }) as never,
}));

vi.mock(import("../../hooks/useSettings"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    useEnvironmentSettings: ((
      _environmentId: EnvironmentId,
      selector: (settings: typeof DEFAULT_UNIFIED_SETTINGS) => unknown,
    ) => selector({ ...DEFAULT_UNIFIED_SETTINGS, botsEnabled: true })) as never,
  };
});

vi.mock(import("../../state/session"), async (original) => ({
  ...(await original()),
  readEnvironmentScope: () => true,
  useEnvironmentScope: () => true,
}));

vi.mock(import("../../state/entities"), async (original) => ({
  ...(await original()),
  useProjects: () =>
    [
      {
        id: projectId,
        environmentId,
        title: "Project",
        workspaceRoot: "/work/project",
        archivedAt: null,
        pinnedAt: null,
      },
    ] as never,
}));

vi.mock(import("../../state/query"), async (original) => {
  const actual = await original();
  const React = await import("react");
  return {
    ...actual,
    useEnvironmentQuery: ((
      query: { readonly __marker?: string; readonly input?: { readonly roomId?: string } } | null,
    ) => {
      React.useSyncExternalStore(
        (listener) => {
          state.queryListeners.add(listener);
          return () => state.queryListeners.delete(listener);
        },
        () => state.queryVersion,
      );
      if (query === null) return { data: null, error: null, refresh: () => notifyQueryChange() };
      switch (query.__marker) {
        case "botsGroupGet":
          return {
            data: { group: state.group, members: state.members },
            error: null,
            refresh: () => notifyQueryChange(),
          };
        case "botsLive":
          return {
            data: { bots: state.bots, threads: [] },
            error: null,
            refresh: () => notifyQueryChange(),
          };
        case "botsGroupRoomsSubscribe":
          return {
            data: { rooms: state.roomViews },
            error: null,
            refresh: () => notifyQueryChange(),
          };
        case "botsGroupItemsSubscribe":
          return {
            data: { items: state.items, handoffs: [] },
            error: null,
            refresh: () => notifyQueryChange(),
          };
        case "botsGroupMessagesSubscribe":
          return {
            data: { messages: state.messagesByRoom[query.input?.roomId ?? ""] ?? [] },
            error: null,
            refresh: () => notifyQueryChange(),
          };
        case "scheduledTasksLive":
          return {
            data: { tasks: [] },
            error: null,
            refresh: () => notifyQueryChange(),
          };
        default:
          return { data: null, error: null, refresh: () => notifyQueryChange() };
      }
    }) as never,
  };
});

vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  const { Atom: ReactivityAtom } = await import("effect/reactivity");
  const allowAtom = ReactivityAtom.make(true);
  const keybindingsAtom = ReactivityAtom.make([] as never);
  const marker = (kind: string) => (target: unknown) => ({
    __marker: kind,
    ...(target as object),
  });
  const perm = () => allowAtom;
  return {
    ...actual,
    primaryServerKeybindingsAtom: keybindingsAtom as never,
    serverEnvironment: {
      ...actual.serverEnvironment,
      botsGroupGet: marker("botsGroupGet") as never,
      botsLive: marker("botsLive") as never,
      botsGroupRoomsSubscribe: marker("botsGroupRoomsSubscribe") as never,
      botsGroupItemsSubscribe: marker("botsGroupItemsSubscribe") as never,
      botsGroupMessagesSubscribe: marker("botsGroupMessagesSubscribe") as never,
      scheduledTasksLive: marker("scheduledTasksLive") as never,
      botsGroupUpsert: {
        ...actual.serverEnvironment.botsGroupUpsert,
        permissionAtom: perm,
        run: ((ctx: unknown, payload: { readonly input: BotGroupUpsertInput }) =>
          state.upsertGroup(ctx, payload)) as never,
      },
      botsGroupRoomUpsert: {
        ...actual.serverEnvironment.botsGroupRoomUpsert,
        permissionAtom: perm,
      },
      botsGroupRoomDelete: {
        ...actual.serverEnvironment.botsGroupRoomDelete,
        permissionAtom: perm,
      },
      botsGroupMessageSend: {
        ...actual.serverEnvironment.botsGroupMessageSend,
        permissionAtom: perm,
      },
      botsGroupMemberAdd: {
        ...actual.serverEnvironment.botsGroupMemberAdd,
        permissionAtom: perm,
      },
      botsGroupMemberRemove: {
        ...actual.serverEnvironment.botsGroupMemberRemove,
        permissionAtom: perm,
      },
      botsGroupItemUpsert: {
        ...actual.serverEnvironment.botsGroupItemUpsert,
        permissionAtom: perm,
      },
      botsGroupItemDelete: {
        ...actual.serverEnvironment.botsGroupItemDelete,
        permissionAtom: perm,
      },
      botsGroupItemHandoff: {
        ...actual.serverEnvironment.botsGroupItemHandoff,
        permissionAtom: perm,
      },
      botsGroupItemReply: {
        ...actual.serverEnvironment.botsGroupItemReply,
        permissionAtom: perm,
      },
      runScheduledTaskNow: {
        ...actual.serverEnvironment.runScheduledTaskNow,
        permissionAtom: perm,
      },
      upsertScheduledTask: {
        ...actual.serverEnvironment.upsertScheduledTask,
        permissionAtom: perm,
      },
      setScheduledTaskEnabled: {
        ...actual.serverEnvironment.setScheduledTaskEnabled,
        permissionAtom: perm,
      },
      deleteScheduledTask: {
        ...actual.serverEnvironment.deleteScheduledTask,
        permissionAtom: perm,
      },
    },
  };
});

describe("BotGroupHomePage", () => {
  it("renders 3-pane workspace, switches rooms, sets main chat, and navigates right panel tabs & Level-2 item detail", async () => {
    await page.viewport(1280, 800);
    setup();
    await using screen = await render(
      <SidebarProvider>
        <BotGroupHomePage />
        <ConfirmDialogHost />
      </SidebarProvider>,
      { router: `/bots/groups/${environmentId}/${groupId}` },
    );

    const workspace = screen.getByTestId("bot-group-home-page");
    await expect.element(workspace).toBeVisible();
    // De-modalized: no modal dialog wraps the group workspace.
    await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();

    // Room Tab Bar switches rooms cleanly.
    const roomBar = screen.getByTestId("bot-group-room-bar");
    await expect.element(roomBar).toBeVisible();
    await expect.element(screen.getByText("Welcome to General room.")).toBeVisible();

    await userEvent.click(roomBar.getByRole("tab", { name: "Triage", exact: true }));
    await expect.element(screen.getByText("Triage queue has 2 items.")).toBeVisible();

    // "Set as main chat" calls botsGroupUpsert with mainRoomId.
    await userEvent.click(roomBar.getByRole("button", { name: "Actions for Triage", exact: true }));
    await userEvent.click(page.getByRole("menuitem", { name: "Set as main chat", exact: true }));
    await vi.waitFor(() =>
      expect(state.upsertGroup).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          environmentId,
          input: expect.objectContaining({
            id: groupId,
            mainRoomId: triageRoomId,
          }),
        }),
      ),
    );

    // Right panel Home tab opens Level-2 Group Item Detail drawer.
    const rightPanel = screen.getByTestId("bot-group-right-panel");
    await expect.element(rightPanel).toBeVisible();
    await userEvent.click(rightPanel.getByText("Approve production deploy"));
    const itemDetail = screen.getByTestId("bot-group-item-detail");
    await expect.element(itemDetail).toBeVisible();
    await expect.element(itemDetail.getByText("Waiting for deploy sign-off")).toBeVisible();
    await userEvent.click(itemDetail.getByRole("button", { name: "Back to items" }));
    await expect.element(screen.getByTestId("bot-group-item-detail")).not.toBeInTheDocument();

    // Right panel switches to Members and Automations tabs.
    await userEvent.click(rightPanel.getByRole("tab", { name: "Members" }));
    await expect.element(rightPanel.getByText("@alpha-rev")).toBeVisible();
    await expect.element(rightPanel.getByText("@beta-ops")).toBeVisible();

    await userEvent.click(rightPanel.getByRole("tab", { name: "Automations" }));
    await expect
      .element(rightPanel.getByText("No scheduled tasks belong to this group yet."))
      .toBeVisible();
  });
});

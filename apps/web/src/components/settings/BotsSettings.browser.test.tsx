import * as Effect from "effect/Effect";
import { Atom } from "effect/reactivity";
import {
  BotError,
  BotId,
  DEFAULT_UNIFIED_SETTINGS,
  EnvironmentId,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  type Bot,
  type BotHomeFile,
  type BotHomeFileRevision,
  type BotSendResult,
  type BotThreadAssociation,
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

const state = vi.hoisted(() => ({
  environmentId: "laptop",
  bots: [] as Bot[],
  threads: [] as BotThreadAssociation[],
  soul: null as unknown as BotHomeFile,
  memory: null as unknown as BotHomeFile,
  soulRevisions: [] as BotHomeFileRevision[],
  memoryRevisions: [] as BotHomeFileRevision[],
  refresh: vi.fn(),
  upsert: vi.fn(),
  remove: vi.fn(),
  write: vi.fn(),
  send: vi.fn(),
  updateSettings: vi.fn(),
  botsEnabled: true,
}));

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
  state.memory = homeFile("memory", 1, "Memory v1");
  state.soulRevisions = [revision("soul", 2, "Soul v2"), revision("soul", 1, "Soul v1", "agent")];
  state.memoryRevisions = [revision("memory", 1, "Memory v1")];
  state.refresh.mockReset();
  state.upsert.mockReset().mockReturnValue(Effect.succeed({ bot }));
  state.remove.mockReset().mockReturnValue(Effect.succeed({ botId }));
  state.write.mockReset().mockReturnValue(Effect.succeed(state.soul));
  state.send.mockReset().mockReturnValue(Effect.succeed(sendResult));
  state.updateSettings.mockReset();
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
    },
  };
});

vi.mock(import("../../state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: ((request: unknown) => {
    const refresh = state.refresh;
    const empty = { data: null, error: null, isPending: false, refresh };
    if (request === null || typeof request !== "object" || !("__marker" in request)) {
      return empty;
    }
    const marker = request as { __marker: string; input?: { readonly kind?: string } };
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
      default:
        return empty;
    }
  }) as never,
}));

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

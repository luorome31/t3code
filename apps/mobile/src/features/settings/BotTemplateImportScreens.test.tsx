import { RegistryContext } from "@effect/atom-react";
import {
  BotError,
  BotId,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  type BotImportPlan,
  type BotTemplateListResult,
  type BotTemplatePreviewResult,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

type InputProps = {
  readonly accessibilityLabel: string;
  readonly value: string;
  readonly onChangeText: (value: string) => void;
};

const { Children, inputs, mocks } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => children,
  inputs: new Map<string, InputProps>(),
  mocks: {
    replace: vi.fn(),
    navigate: vi.fn(),
    templateCreate: vi.fn(),
    importApply: vi.fn(),
    refresh: vi.fn(),
    templates: null as unknown,
    preview: null as unknown,
    bots: [] as unknown[],
    importPlan: null as unknown,
    importInspectError: null as string | null,
    projects: [] as readonly {
      readonly environmentId: string;
      readonly id: string;
      readonly title: string;
    }[],
    filter: {
      availableTargets: [] as readonly {
        readonly environmentId: string;
        readonly label: string;
      }[],
      selectedTargets: [] as readonly {
        readonly environmentId: string;
        readonly label: string;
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
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ navigate: mocks.navigate, replace: mocks.replace }),
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { readonly children?: ReactNode }) => <span>{children}</span>,
  AppTextInput: (props: InputProps) => {
    inputs.set(props.accessibilityLabel, props);
    return null;
  },
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/Button", () => ({
  Button: ({
    label,
    accessibilityLabel,
    onPress,
    disabled,
  }: {
    readonly label: string;
    readonly accessibilityLabel?: string;
    readonly onPress: () => void;
    readonly disabled?: boolean;
  }) => (
    <button
      type="button"
      aria-label={accessibilityLabel}
      onClick={onPress}
      disabled={Boolean(disabled)}
    >
      {label}
    </button>
  ),
}));
vi.mock("../../components/ui/Menu", () => ({
  Menu: ({
    actions,
    onPressAction,
  }: {
    readonly actions: readonly { readonly id: string; readonly title: string }[];
    readonly onPressAction: (event: { readonly nativeEvent: { readonly event: string } }) => void;
  }) =>
    actions.map(({ id, title }) => (
      <button key={id} type="button" onClick={() => onPressAction({ nativeEvent: { event: id } })}>
        Select {title}
      </button>
    )),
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
      <button key={value} type="button" onClick={() => onSelect(value)}>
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
vi.mock("./components/SettingsSwitchRow", () => ({
  SettingsSwitchRow: ({
    label,
    value,
    onValueChange,
  }: {
    readonly label: string;
    readonly value: boolean | null;
    readonly onValueChange: (value: boolean) => void;
  }) => (
    <button type="button" onClick={() => onValueChange(value !== true)}>
      {label}
    </button>
  ),
}));
vi.mock("./settings-environment-filter", () => ({
  useSettingsEnvironmentFilter: () => mocks.filter,
}));
vi.mock("../../state/entities", () => ({
  useProjects: () => mocks.projects,
  useEnvironmentServerConfig: () => null,
}));
vi.mock("../../lib/modelOptions", () => ({
  buildModelOptions: () => [
    {
      key: "codex:gpt-5.4",
      label: "Codex · GPT-5.4",
      selection: { instanceId: "codex", model: "gpt-5.4" },
    },
  ],
  resolveDefaultableModelSelection: () => ({ instanceId: "codex", model: "gpt-5.4" }),
  resolveNewTaskModelSelection: () => ({ instanceId: "codex", model: "gpt-5.4" }),
}));
vi.mock("../../state/session", () => ({ readEnvironmentScope: () => true }));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    botsTemplatesList: () => ({ type: "templates" }),
    botsTemplatePreview: ({ input }: { readonly input: { readonly templateId: string } }) => ({
      type: "templatePreview",
      templateId: input.templateId,
    }),
    botsTemplateCreate: { kind: "templateCreate", permissionAtom: () => Atom.make(true) },
    botsLive: () => ({ type: "botsLive" }),
    botsImportInspect: ({ input }: { readonly input: { readonly path: string } }) => ({
      type: "importInspect",
      path: input.path,
    }),
    botsImportApply: { kind: "importApply", permissionAtom: () => Atom.make(true) },
  },
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (
    atom: {
      readonly type?: string;
      readonly path?: string;
    } | null,
  ) => {
    if (atom?.type === "templates") {
      return { data: mocks.templates, error: null, refresh: mocks.refresh };
    }
    if (atom?.type === "templatePreview") {
      return { data: mocks.preview, error: null, refresh: mocks.refresh };
    }
    if (atom?.type === "botsLive") {
      return { data: { bots: mocks.bots }, error: null, refresh: mocks.refresh };
    }
    if (atom?.type === "importInspect") {
      return {
        data: mocks.importPlan,
        error: mocks.importInspectError,
        isPending: false,
        refresh: mocks.refresh,
      };
    }
    return { data: null, error: null, refresh: mocks.refresh };
  },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: { readonly kind?: string }) =>
    command.kind === "templateCreate" ? mocks.templateCreate : mocks.importApply,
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
vi.mock("../files/FileMarkdownPreview", () => ({
  useMarkdownPreviewStyles: () => ({ nativeTextStyle: {} }),
}));
vi.mock("../../native/SelectableMarkdownText", () => ({
  SelectableMarkdownText: ({ markdown }: { readonly markdown: string }) => (
    <span data-markdown="true">{markdown}</span>
  ),
}));

import { appAtomRegistry } from "../../state/atom-registry";
import {
  SettingsBotImportRouteScreen,
  SettingsBotTemplatesRouteScreen,
} from "./BotTemplateImportScreens";

const environmentId = EnvironmentId.make("environment");
const botId = BotId.make("bot");

const templates = {
  templates: [
    {
      id: "reviewer",
      version: 1,
      name: "Reviewer",
      description: "Reviews pull requests",
      purpose: "Keep reviews moving",
    },
  ],
} satisfies BotTemplateListResult;

const preview = {
  template: templates.templates[0]!,
  name: "Reviewer",
  purpose: "Keep reviews moving",
  files: [{ path: "soul.md", content: "You review pull requests.", bytes: 24 }],
  tasks: [
    {
      title: "Daily review",
      prompt: "Review open pull requests.",
      schedule: { type: "fixed_time", timeOfDay: "09:00", weekdays: [1] },
      enabled: false,
    },
  ],
  requiresHomeProjectId: false,
} satisfies BotTemplatePreviewResult;

const importPlan = {
  sourcePath: "/tmp/bot",
  layout: "openclaw",
  files: [
    {
      kind: "soul",
      sourcePath: "SOUL.md",
      targetPath: "soul.md",
      content: "Imported soul.",
      bytes: 14,
    },
  ],
  tasks: [
    {
      title: "Imported task",
      prompt: "Run the imported task.",
      schedule: { type: "interval", everyMs: 3_600_000 },
    },
  ],
  skipped: [{ sourcePath: "credentials.json", reason: "credential_file_skipped" }],
  warnings: ["Skipped secrets."],
  planHash: "plan-hash-1",
  untrusted: true,
  requiresConfirmation: true,
} satisfies BotImportPlan;

const failure = (cause: unknown) => ({ _tag: "Failure", cause });
const success = (value: unknown) => ({ _tag: "Success", value });

let root: Root;
let container: HTMLDivElement;

function render(node: ReactNode) {
  act(() =>
    root.render(
      <RegistryContext.Provider value={appAtomRegistry}>{node}</RegistryContext.Provider>,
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
  const match = Array.from(container.querySelectorAll("button")).find((element) =>
    element.textContent?.includes(text),
  );
  if (!match) throw new Error(`Missing button containing: ${text}`);
  return match;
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
  mocks.replace.mockReset();
  mocks.navigate.mockReset();
  mocks.templateCreate.mockReset();
  mocks.importApply.mockReset();
  mocks.refresh.mockReset();
  mocks.templates = templates;
  mocks.preview = preview;
  mocks.bots = [{ id: botId, name: "Triage", purpose: "Watch issues", homeProjectId: "project" }];
  mocks.importPlan = importPlan;
  mocks.importInspectError = null;
  mocks.projects = [{ environmentId: "environment", id: "project", title: "Project" }];
  mocks.filter = {
    availableTargets: [{ environmentId: "environment", label: "Environment" }],
    selectedTargets: [{ environmentId: "environment", label: "Environment" }],
    selectedProjectKey: null,
    projectGroups: [],
  };
  mocks.requestCounter = 0;
});

afterEach(() => {
  act(() => root.unmount());
});

describe("create bot from template screen", () => {
  it("previews template files and paused tasks and creates the bot", async () => {
    mocks.templateCreate.mockResolvedValue(
      success({ bot: { id: "new-bot" }, preview, soul: {}, memory: {}, createdTaskIds: [] }),
    );
    render(<SettingsBotTemplatesRouteScreen />);

    expect(container.textContent).toContain("Reviewer");
    expect(container.textContent).toContain("Reviews pull requests");
    act(() => button("Preview").click());
    expect(container.textContent).toContain("soul.md");
    expect(container.textContent).toContain("Daily review");
    expect(container.textContent).toContain("Paused");
    act(() => button("Show file content").click());
    expect(container.textContent).toContain("You review pull requests.");
    act(() => button("Show prompt").click());
    expect(container.textContent).toContain("Review open pull requests.");

    act(() => input("Bot name").onChangeText("My Reviewer"));
    await act(async () => button("Create bot").click());
    expect(mocks.templateCreate).toHaveBeenCalledWith({
      environmentId,
      input: {
        templateId: "reviewer",
        name: "My Reviewer",
        homeProjectId: ProjectId.make("project"),
        modelSelection: {
          instanceId: ProviderInstanceId.make("codex"),
          model: "gpt-5.4",
        },
        clientRequestId: "request-1",
      },
    });
    expect(mocks.replace).toHaveBeenCalledWith("SettingsBotHome", {
      environmentId: "environment",
      botId: "new-bot",
    });
  });

  it("uses only the filtered environment and project as the template destination", async () => {
    mocks.templateCreate.mockResolvedValue(
      success({ bot: { id: "new-bot" }, preview, soul: {}, memory: {}, createdTaskIds: [] }),
    );
    mocks.filter = {
      availableTargets: [
        { environmentId: "environment-a", label: "Environment A" },
        { environmentId: "environment-b", label: "Environment B" },
      ],
      selectedTargets: [{ environmentId: "environment-b", label: "Environment B" }],
      selectedProjectKey: "b-project",
      projectGroups: [
        {
          key: "b-project",
          members: [{ project: { environmentId: "environment-b", id: "b-project" } }],
        },
      ],
    };
    mocks.projects = [
      { environmentId: "environment-a", id: "project-a", title: "Project A" },
      { environmentId: "environment-b", id: "b-project", title: "Project B" },
      { environmentId: "environment-b", id: "b-other", title: "Other B project" },
    ];
    render(<SettingsBotTemplatesRouteScreen />);

    expect(container.textContent).toContain("Environment B");
    expect(container.textContent).not.toContain("Environment A");
    expect(container.textContent).toContain("Project B");
    expect(container.textContent).not.toContain("Other B project");
    act(() => button("Preview").click());
    await act(async () => button("Create bot").click());
    expect(mocks.templateCreate).toHaveBeenCalledWith({
      environmentId: "environment-b",
      input: expect.objectContaining({ homeProjectId: ProjectId.make("b-project") }),
    });
  });

  it("resets the template destination when the environment filter changes", async () => {
    mocks.templateCreate.mockResolvedValue(
      success({ bot: { id: "new-bot" }, preview, soul: {}, memory: {}, createdTaskIds: [] }),
    );
    mocks.projects = [
      { environmentId: "environment-a", id: "project-a", title: "Project A" },
      { environmentId: "environment-b", id: "b-project", title: "Project B" },
    ];
    mocks.filter = {
      availableTargets: [
        { environmentId: "environment-a", label: "Environment A" },
        { environmentId: "environment-b", label: "Environment B" },
      ],
      selectedTargets: [
        { environmentId: "environment-a", label: "Environment A" },
        { environmentId: "environment-b", label: "Environment B" },
      ],
      selectedProjectKey: null,
      projectGroups: [],
    };
    render(<SettingsBotTemplatesRouteScreen />);
    act(() => button("Select Environment B").click());
    expect(container.textContent).toContain("Project B");

    mocks.filter = {
      ...mocks.filter,
      selectedTargets: [{ environmentId: "environment-a", label: "Environment A" }],
    };
    render(<SettingsBotTemplatesRouteScreen />);
    expect(container.textContent).toContain("Environment A");
    expect(container.textContent).toContain("Project A");
    expect(container.textContent).not.toContain("Environment B");
    act(() => button("Preview").click());
    await act(async () => button("Create bot").click());
    expect(mocks.templateCreate).toHaveBeenCalledWith({
      environmentId: "environment-a",
      input: expect.objectContaining({ homeProjectId: ProjectId.make("project-a") }),
    });
  });
});

describe("import bot folder screen", () => {
  it("inspects a plan, confirms untrusted content, and handles an import change", async () => {
    mocks.importApply
      .mockResolvedValueOnce(failure(new BotError({ reason: "import_changed" })))
      .mockResolvedValueOnce(
        success({
          botId,
          importId: "import-1",
          plan: importPlan,
          appliedFiles: ["soul.md"],
          createdTaskIds: ["task-1"],
        }),
      );
    render(<SettingsBotImportRouteScreen />);

    expect(container.textContent).toContain("Triage");
    act(() => input("Bot folder path").onChangeText("/tmp/bot"));
    act(() => button("Inspect").click());
    expect(container.textContent).toContain("OpenClaw");
    expect(container.textContent).toContain("Skipped secrets.");
    expect(container.textContent).toContain("Files to import (1)");
    expect(container.textContent).toContain("soul.md");
    expect(container.textContent).toContain("Tasks to create (1)");
    expect(container.textContent).toContain("Imported task");
    expect(container.textContent).toContain("Paused");
    expect(container.textContent).toContain("Skipped entries (1)");
    expect(container.textContent).toContain("credentials.json");
    expect(container.textContent).toContain("Credentials skipped");
    act(() => button("Show file content").click());
    expect(container.textContent).toContain("Imported soul.");
    act(() => button("Show prompt").click());
    expect(container.textContent).toContain("Run the imported task.");

    act(() => buttonContaining("I understand imported content is untrusted").click());
    await act(async () => button("Apply import").click());
    expect(mocks.importApply).toHaveBeenCalledWith({
      environmentId,
      input: {
        botId: "bot",
        path: "/tmp/bot",
        confirmed: true,
        expectedPlanHash: "plan-hash-1",
      },
    });
    expect(container.textContent).toContain("changed since it was inspected");

    const before = mocks.refresh.mock.calls.length;
    act(() => button("Inspect again").click());
    expect(mocks.refresh.mock.calls.length).toBe(before + 1);
    act(() => buttonContaining("I understand imported content is untrusted").click());
    await act(async () => button("Apply import").click());
    expect(mocks.importApply).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain("Import complete");
    expect(container.textContent).toContain("Files imported: 1");
    expect(container.textContent).toContain("Paused tasks created: 1");
  });

  it("imports only into the filtered environment and project", async () => {
    const filteredBotId = BotId.make("bot-b");
    mocks.filter = {
      availableTargets: [
        { environmentId: "environment-a", label: "Environment A" },
        { environmentId: "environment-b", label: "Environment B" },
      ],
      selectedTargets: [{ environmentId: "environment-b", label: "Environment B" }],
      selectedProjectKey: "b-project",
      projectGroups: [
        {
          key: "b-project",
          members: [{ project: { environmentId: "environment-b", id: "b-project" } }],
        },
      ],
    };
    mocks.bots = [
      {
        id: filteredBotId,
        name: "Triage B",
        purpose: "Watch B issues",
        homeProjectId: "b-project",
      },
      {
        id: BotId.make("bot-other"),
        name: "Other bot",
        purpose: "Outside filter",
        homeProjectId: "b-other",
      },
    ];
    mocks.importApply.mockResolvedValue(
      success({
        botId: filteredBotId,
        importId: "import-1",
        plan: importPlan,
        appliedFiles: ["soul.md"],
        createdTaskIds: [],
      }),
    );
    render(<SettingsBotImportRouteScreen />);

    expect(container.textContent).toContain("Environment B");
    expect(container.textContent).not.toContain("Environment A");
    expect(container.textContent).toContain("Triage B");
    expect(container.textContent).not.toContain("Other bot");
    act(() => input("Bot folder path").onChangeText("/tmp/bot"));
    act(() => button("Inspect").click());
    act(() => buttonContaining("I understand imported content is untrusted").click());
    await act(async () => button("Apply import").click());
    expect(mocks.importApply).toHaveBeenCalledWith({
      environmentId: "environment-b",
      input: expect.objectContaining({ botId: filteredBotId }),
    });
  });

  it("shows the inspect prompt after editing a path whose inspection failed", () => {
    mocks.importInspectError = "Folder not found";
    render(<SettingsBotImportRouteScreen />);

    act(() => input("Bot folder path").onChangeText("/tmp/missing"));
    act(() => button("Inspect").click());
    expect(container.textContent).toContain("Folder not found");

    act(() => input("Bot folder path").onChangeText("/tmp/other"));
    expect(container.textContent).not.toContain("Folder not found");
    expect(container.textContent).toContain("Click Inspect to preview the edited path.");
  });
});

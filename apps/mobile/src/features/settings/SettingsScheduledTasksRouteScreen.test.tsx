import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId, ProjectId, ScheduledTaskId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { SCHEDULED_TASK_CLIENT_CAPABILITIES } from "@t3tools/client-runtime/scheduled-task-capabilities";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

type TextInputProps = {
  readonly accessibilityLabel?: string;
  readonly value?: string;
  readonly onChangeText?: (value: string) => void;
};

const { Children, mocks } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => children,
  mocks: {
    upsert: vi.fn(),
    alert: vi.fn(),
    confirm: vi.fn(),
    preventRemove: null as ((event: { data: { action: unknown } }) => void) | null,
    tasks: [] as ScheduledTask[],
    taskListInputs: [] as unknown[],
    inputs: new Map<string, TextInputProps>(),
    serverConfig: null as unknown,
    timePicker: null as {
      value: Date;
      onValueChange: (event: unknown, selected: Date) => void;
    } | null,
  },
}));
vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  View: Children,
  TextInput: (props: TextInputProps) => {
    mocks.inputs.set(props.accessibilityLabel ?? "", props);
    return null;
  },
  Pressable: ({ children, onPress }: { children?: ReactNode; onPress: () => void }) => (
    <button onClick={onPress}>{children}</button>
  ),
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ isFocused: () => false }),
  usePreventRemove: (_prevent: boolean, callback: NonNullable<typeof mocks.preventRemove>) => {
    mocks.preventRemove = callback;
  },
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@expo/ui/community/datetime-picker", () => ({
  DateTimePicker: (props: NonNullable<typeof mocks.timePicker>) => {
    mocks.timePicker = props;
    return null;
  },
}));
vi.mock("../../components/ui/Dialog", () => ({ alert: mocks.alert, confirm: mocks.confirm }));
vi.mock("../../components/ui/AppText", () => ({ AppText: Children }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/EnvironmentMachineSymbol", () => ({
  EnvironmentMachineSymbol: () => null,
  ENVIRONMENT_MACHINE_SYMBOLS: {},
}));
vi.mock("../../components/ui/Menu", () => ({
  Menu: ({
    actions,
    onPressAction,
  }: {
    actions: readonly { id: string; title: string }[];
    onPressAction: (event: { nativeEvent: { event: string } }) => void;
  }) =>
    actions.map(({ id, title }) => (
      <button key={id} onClick={() => onPressAction({ nativeEvent: { event: id } })}>
        Select {title}
      </button>
    )),
}));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: Children }));
vi.mock("./components/SettingsScreen", () => ({ SettingsScreen: Children }));
vi.mock("./components/SettingsSection", () => ({ SettingsSection: Children }));
vi.mock("./components/SettingsEnvironmentFilterHeader", () => ({
  useSettingsEnvironmentMenu: () => null,
}));
vi.mock("./components/ScheduledTaskPromptField", () => ({ ScheduledTaskPromptField: () => null }));
vi.mock("../layout/workspace/useSelectWorkspaceDetail", () => ({
  useSelectWorkspaceDetail: () => vi.fn(),
}));
vi.mock("../../state/threads", () => ({ threadFamilies: {} }));
vi.mock("../../state/preferences", () => ({
  mobilePreferencesAtom: Atom.make(AsyncResult.initial()),
}));
vi.mock("../../lib/copyTextWithHaptic", () => ({ tryCopyTextWithHaptic: vi.fn() }));
vi.mock("../voice-input/useVoiceInputController", () => ({
  useVoiceInputController: () => ({ blocksSubmission: false }),
}));
vi.mock("../../components/ui/Button", () => ({
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button onClick={onPress}>{label}</button>
  ),
}));
vi.mock("../../components/ui/SegmentedControl", () => ({
  SegmentedControl: ({
    options,
    onSelect,
  }: {
    options: readonly { value: string; label: string }[];
    onSelect: (value: string) => void;
  }) =>
    options.map(({ value, label }) => (
      <button key={value} onClick={() => onSelect(value)}>
        {label}
      </button>
    )),
}));
vi.mock("../../components/ui/ThemedSwitch", () => ({
  ThemedSwitch: ({
    accessibilityLabel,
    value,
    onValueChange,
  }: {
    accessibilityLabel?: string;
    value: boolean;
    onValueChange: (value: boolean) => void;
  }) => (
    <button onClick={() => onValueChange(!value)}>{accessibilityLabel ?? "Toggle enabled"}</button>
  ),
}));
vi.mock("../../state/entities", () => ({
  useProjects: () => [
    { environmentId: "environment", id: "project", title: "Project" },
    { environmentId: "target", id: "target-project", title: "Target project" },
  ],
  useServerConfigs: () => new Map(),
  useEnvironmentServerConfig: () => mocks.serverConfig,
  useQuietThreadShell: () => null,
}));
vi.mock("./settings-environment-filter", () => ({
  useSettingsEnvironmentFilter: () => ({
    selectedTargets: [{ environmentId: "environment", label: "Environment" }],
    availableTargets: [
      { environmentId: "environment", label: "Environment" },
      { environmentId: "target", label: "Target" },
    ],
    selectedProjectKey: null,
    projectGroups: [],
  }),
}));
vi.mock("../../lib/modelOptions", () => ({
  buildModelOptions: () => [],
  resolveDefaultableModelSelection: () => null,
  resolveNewTaskModelSelection: () => null,
}));
vi.mock("../../state/session", () => ({
  readEnvironmentScope: () => true,
  usePreparedConnection: () => ({ _tag: "None" }),
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    scheduledTasksLive: ({ input }: { readonly input: unknown }) => {
      mocks.taskListInputs.push(input);
      return {};
    },
    upsertScheduledTask: { permissionAtom: () => Atom.make(true) },
  },
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: () => ({ data: { tasks: mocks.tasks, threads: [] } }),
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => mocks.upsert }));
vi.mock("../../state/queries", () => ({
  usePaginatedBranches: () => ({ refs: [], data: null, error: null }),
}));

import { appAtomRegistry } from "../../state/atom-registry";
import { editDraft } from "./scheduledTaskDraft";
import {
  scheduledTaskEditorSessionAtom,
  startScheduledTaskEditor,
} from "./scheduled-task-editor-state";
import { SettingsScheduledTaskEditRouteScreen } from "./SettingsScheduledTasksRouteScreen";

function serverConfig(capabilities: Record<string, boolean>) {
  return {
    environment: { platform: { os: "linux", arch: "x64" }, capabilities },
    settings: {},
    providers: [],
  };
}
function renderScreen() {
  act(() =>
    root.render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <SettingsScheduledTaskEditRouteScreen />
      </RegistryContext.Provider>,
    ),
  );
}
let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  root = createRoot(container);
  mocks.alert.mockReset();
  mocks.confirm.mockReset();
  mocks.upsert.mockReset();
  mocks.timePicker = null;
  mocks.upsert.mockResolvedValue({ _tag: "Success" });
  mocks.taskListInputs = [];
  mocks.inputs.clear();
  mocks.serverConfig = serverConfig({ scheduledTaskPrecheck: true });
  const task: ScheduledTask = {
    id: ScheduledTaskId.make("task"),
    title: "Task",
    prompt: "Prompt",
    enabled: true,
    schedule: { type: "fixed_time", timeOfDay: "05:00" },
    projectId: ProjectId.make("project"),
    threadId: null,
    sendMode: "queue",
    workspaceStrategy: { type: "root" },
    modelSelection: {
      instanceId: ProviderInstanceId.make("codex"),
      model: "model",
    },
    runtimeMode: "full-access",
    interactionMode: "default",
    createdBy: "user",
    creationSource: "mobile",
    createdAt: "2026-10-22T00:00:00.000Z",
    updatedAt: "2026-10-22T00:00:00.000Z",
    nextRunAt: null,
    lastRunAt: null,
    lastRunStatus: "never",
    lastRunError: null,
    runCount: 0,
  };
  mocks.tasks = [task];
  const draft = editDraft(task);
  startScheduledTaskEditor({
    environmentId: EnvironmentId.make("environment"),
    environmentLabel: "Environment",
    draft: { ...draft, schedule: { ...draft.schedule, intervalMinutes: "60" } },
  });
  renderScreen();
});
afterEach(() => {
  act(() => root.unmount());
  appAtomRegistry.set(scheduledTaskEditorSessionAtom, null);
});
function button(label: string) {
  const element = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent === label,
  );
  if (!element) throw new Error(`Missing button: ${label}`);
  return element;
}
function textInput(label: string): TextInputProps {
  const props = mocks.inputs.get(label);
  if (!props) throw new Error(`Missing text input: ${label}`);
  return props;
}
function changeText(label: string, value: string) {
  const props = textInput(label);
  if (!props.onChangeText) throw new Error(`Text input is read-only: ${label}`);
  props.onChangeText(value);
}
it("lets Android Back close the discard question", () => {
  act(() => mocks.preventRemove?.({ data: { action: { type: "GO_BACK" } } }));

  // Android closes a confirm on Back, but an alert only when it is cancelable.
  const alertOptions = mocks.alert.mock.lastCall?.[3];
  expect(mocks.confirm.mock.calls.length + mocks.alert.mock.calls.length).toBe(1);
  expect(mocks.confirm.mock.calls.length === 1 || alertOptions?.cancelable === true).toBe(true);
});
describe("scheduled task batched edits", () => {
  it("submits the selected interval when saved before React commits", async () => {
    await act(async () => {
      button("Interval").click();
      button("Save changes").click();
    });
    expect(mocks.alert).not.toHaveBeenCalled();
    expect(mocks.upsert).toHaveBeenCalledExactlyOnceWith({
      environmentId: "environment",
      input: expect.objectContaining({
        id: "task",
        requireExisting: true,
        schedule: { type: "interval", everyMs: 3_600_000 },
      }),
    });
  });
  it("retains the interval when enabled changes before React commits", async () => {
    act(() => {
      button("Interval").click();
      button("Task enabled").click();
    });
    expect(appAtomRegistry.get(scheduledTaskEditorSessionAtom)?.current?.draft.schedule.mode).toBe(
      "interval",
    );
    await act(async () => button("Save changes").click());
    expect(mocks.alert).not.toHaveBeenCalled();
    expect(mocks.upsert).toHaveBeenCalledExactlyOnceWith({
      environmentId: "environment",
      input: expect.objectContaining({
        id: "task",
        requireExisting: true,
        enabled: false,
        schedule: { type: "interval", everyMs: 3_600_000 },
      }),
    });
  });
  it("keeps every webhook filter added before React commits", () => {
    act(() => button("On webhook").click());
    act(() => {
      button("Add filter").click();
      button("Add filter").click();
    });
    expect(
      appAtomRegistry.get(scheduledTaskEditorSessionAtom)?.current?.draft.schedule.filters,
    ).toHaveLength(2);
  });
  it("keeps the target project when an old picker fires after changing environments", () => {
    const editor = appAtomRegistry.get(scheduledTaskEditorSessionAtom)?.current;
    if (!editor) throw new Error("Missing editor");
    act(() => startScheduledTaskEditor({ ...editor, draft: { ...editor.draft, task: null } }));
    act(() => {
      button("Select Target").click();
      button("Interval").click();
      button("Select Project").click();
    });
    expect(appAtomRegistry.get(scheduledTaskEditorSessionAtom)?.current).toMatchObject({
      environmentId: "target",
      draft: { projectId: "target-project", schedule: { mode: "interval" } },
    });
  });

  it("keeps a fixed time on a DST spring-forward day in the phone's zone", () => {
    const editor = appAtomRegistry.get(scheduledTaskEditorSessionAtom)?.current;
    if (!editor) throw new Error("Missing editor");
    const previousZone = process.env.TZ;
    process.env.TZ = "America/New_York";
    vi.useFakeTimers({ toFake: ["Date"] });
    // 02:00 to 02:59 does not exist in New York on this day.
    vi.setSystemTime(new Date("2026-03-08T12:00:00-04:00"));
    try {
      act(() =>
        startScheduledTaskEditor({
          ...editor,
          draft: { ...editor.draft, schedule: { ...editor.draft.schedule, timeOfDay: "02:30" } },
        }),
      );
      const timeRow = Array.from(container.querySelectorAll("button")).find((element) =>
        element.textContent?.startsWith("Time"),
      );
      if (!timeRow) throw new Error("Missing time row");
      const label = timeRow.textContent;
      act(() => timeRow.click());
      const picker = mocks.timePicker;
      if (!picker) throw new Error("Missing time picker");
      // Native pickers keep the value's date and set the chosen local hour and minute.
      const picked = new Date(picker.value);
      picked.setHours(2, 30);
      act(() => picker.onValueChange({}, picked));
      expect({
        label,
        pickerTime: [picker.value.getHours(), picker.value.getMinutes()],
        saved: appAtomRegistry.get(scheduledTaskEditorSessionAtom)?.current?.draft.schedule
          .timeOfDay,
      }).toEqual({
        label: `Time${new Date(Date.UTC(2000, 0, 1, 2, 30)).toLocaleTimeString([], {
          hour: "numeric",
          minute: "2-digit",
          timeZone: "UTC",
        })}`,
        pickerTime: [2, 30],
        saved: "02:30",
      });
    } finally {
      vi.useRealTimers();
      if (previousZone === undefined) delete process.env.TZ;
      else process.env.TZ = previousZone;
    }
  });

  it("negotiates capabilities and saves a cron schedule with a time zone", async () => {
    act(() => button("Cron").click());
    act(() => changeText("Cron expression", "0 9 * * 1-5"));
    act(() => changeText("Time zone", "Europe/Berlin"));
    await act(async () => button("Save changes").click());
    expect(mocks.alert).not.toHaveBeenCalled();
    expect(mocks.upsert).toHaveBeenCalledWith({
      environmentId: "environment",
      input: expect.objectContaining({
        id: "task",
        requireExisting: true,
        schedule: { type: "cron", expression: "0 9 * * 1-5", timeZone: "Europe/Berlin" },
        capabilities: SCHEDULED_TASK_CLIENT_CAPABILITIES,
      }),
    });
    expect(mocks.taskListInputs).toContainEqual({
      capabilities: SCHEDULED_TASK_CLIENT_CAPABILITIES,
    });
  });

  it("saves an RRULE schedule and validates bad expressions before upsert", async () => {
    act(() => button("RRULE").click());
    act(() => changeText("RRULE expression", "FREQ=WEEKLY"));
    await act(async () => button("Save changes").click());
    expect(mocks.alert).toHaveBeenCalledWith(
      "Invalid RRULE schedule",
      expect.stringContaining("FREQ=WEEKLY;BYDAY=MO,WE;BYHOUR=9"),
    );
    expect(mocks.upsert).not.toHaveBeenCalled();

    mocks.alert.mockReset();
    act(() => changeText("RRULE expression", "FREQ=WEEKLY;BYDAY=MO,WE;BYHOUR=9"));
    act(() => changeText("Time zone", "America/New_York"));
    await act(async () => button("Save changes").click());
    expect(mocks.alert).not.toHaveBeenCalled();
    expect(mocks.upsert).toHaveBeenCalledWith({
      environmentId: "environment",
      input: expect.objectContaining({
        schedule: {
          type: "rrule",
          expression: "FREQ=WEEKLY;BYDAY=MO,WE;BYHOUR=9",
          timeZone: "America/New_York",
        },
        capabilities: SCHEDULED_TASK_CLIENT_CAPABILITIES,
      }),
    });
  });

  it("disables precheck on a legacy server and blocks saving one", async () => {
    mocks.serverConfig = serverConfig({});
    act(() => root.unmount());
    root = createRoot(container);
    renderScreen();
    expect(container.textContent).toContain(
      "Precheck commands need a newer server. Update this environment to use them.",
    );
    expect(
      Array.from(container.querySelectorAll("button")).some(
        (element) => element.textContent === "Run a precheck command",
      ),
    ).toBe(false);
    const editor = appAtomRegistry.get(scheduledTaskEditorSessionAtom)?.current;
    if (!editor) throw new Error("Missing editor");
    act(() =>
      startScheduledTaskEditor({
        ...editor,
        draft: {
          ...editor.draft,
          schedule: {
            ...editor.draft.schedule,
            precheckEnabled: true,
            precheckCommand: "test -f ready",
          },
        },
      }),
    );
    act(() => root.unmount());
    root = createRoot(container);
    renderScreen();
    await act(async () => button("Save changes").click());
    expect(mocks.alert).toHaveBeenCalledWith(
      "Precheck is not available here",
      expect.stringContaining("older T3 Code"),
    );
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it("validates and saves precheck settings with capabilities", async () => {
    act(() => button("Run a precheck command").click());
    await act(async () => button("Save changes").click());
    expect(mocks.alert).toHaveBeenCalledWith(
      "Invalid precheck",
      "Enter a command to run before each run, or turn precheck off.",
    );
    expect(mocks.upsert).not.toHaveBeenCalled();

    mocks.alert.mockReset();
    act(() => changeText("Command", "test -f ready"));
    act(() => changeText("Timeout", "5000"));
    act(() => changeText("Max output", "4096"));
    await act(async () => button("Save changes").click());
    expect(mocks.alert).not.toHaveBeenCalled();
    expect(mocks.upsert).toHaveBeenCalledWith({
      environmentId: "environment",
      input: expect.objectContaining({
        id: "task",
        requireExisting: true,
        precheck: { command: "test -f ready", timeoutMs: 5000, maxOutputBytes: 4096 },
        capabilities: SCHEDULED_TASK_CLIENT_CAPABILITIES,
      }),
    });
  });

  it("shows every precheck issue with optional-field guidance and command limits", async () => {
    act(() => button("Run a precheck command").click());
    act(() => changeText("Command", "test -f ready"));
    act(() => changeText("Timeout", "abc"));
    act(() => changeText("Max output", "xyz"));
    expect(container.textContent).toContain(
      "Enter whole milliseconds from 100 to 300000, or leave blank.",
    );
    expect(container.textContent).toContain("Enter whole bytes from 256 to 65536, or leave blank.");
    await act(async () => button("Save changes").click());
    expect(mocks.alert).toHaveBeenCalledWith(
      "Invalid precheck",
      "Enter whole milliseconds from 100 to 300000, or leave blank.\nEnter whole bytes from 256 to 65536, or leave blank.",
    );
    expect(mocks.upsert).not.toHaveBeenCalled();

    mocks.alert.mockReset();
    act(() => changeText("Command", "a".repeat(4001)));
    act(() => changeText("Timeout", ""));
    act(() => changeText("Max output", ""));
    expect(container.textContent).toContain("Use at most 4000 characters.");
    await act(async () => button("Save changes").click());
    expect(mocks.alert).toHaveBeenCalledWith("Invalid precheck", "Use at most 4000 characters.");
  });

  it("keeps inherited bot defaults when saving an unrelated edit", async () => {
    const editor = appAtomRegistry.get(scheduledTaskEditorSessionAtom)?.current;
    const task = editor?.draft.task;
    if (!editor || !task) throw new Error("Missing editor");
    act(() =>
      startScheduledTaskEditor({
        ...editor,
        draft: {
          ...editor.draft,
          task: { ...task, inheritsBotDefaults: true },
          title: "Renamed task",
        },
      }),
    );
    await act(async () => button("Save changes").click());
    expect(mocks.alert).not.toHaveBeenCalled();
    expect(mocks.upsert).toHaveBeenCalled();
    const call = mocks.upsert.mock.calls.at(-1)?.[0] as
      | { readonly input?: Record<string, unknown> }
      | undefined;
    expect(call?.input?.title).toBe("Renamed task");
    expect(call?.input).not.toHaveProperty("modelSelection");
    expect(call?.input).not.toHaveProperty("runtimeMode");
    expect(call?.input).not.toHaveProperty("interactionMode");
  });

  it("keeps inherited bot defaults when the provider implies Fast mode", async () => {
    mocks.serverConfig = {
      ...serverConfig({ scheduledTaskPrecheck: true }),
      providers: [
        {
          instanceId: "codex",
          models: [
            {
              slug: "model",
              capabilities: {
                optionDescriptors: [{ id: "fastMode", type: "boolean" }],
              },
            },
          ],
        },
      ],
    };
    const editor = appAtomRegistry.get(scheduledTaskEditorSessionAtom)?.current;
    const task = editor?.draft.task;
    if (!editor || !task) throw new Error("Missing editor");
    act(() =>
      startScheduledTaskEditor({
        ...editor,
        draft: {
          ...editor.draft,
          task: { ...task, inheritsBotDefaults: true },
          title: "Renamed task",
        },
      }),
    );
    await act(async () => button("Save changes").click());
    expect(mocks.alert).not.toHaveBeenCalled();
    const call = mocks.upsert.mock.calls.at(-1)?.[0] as
      | { readonly input?: Record<string, unknown> }
      | undefined;
    expect(call?.input?.title).toBe("Renamed task");
    expect(call?.input).not.toHaveProperty("modelSelection");
    expect(call?.input).not.toHaveProperty("runtimeMode");
    expect(call?.input).not.toHaveProperty("interactionMode");
  });
});

import { RegistryContext } from "@effect/atom-react";
import { AsyncResult, Atom } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { Children, mocks } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => children,
  mocks: {
    navigate: vi.fn(),
    refresh: vi.fn(),
    savePreferences: vi.fn(),
    showBotsInSidebar: true,
    filter: {
      availableTargets: [] as readonly {
        readonly environmentId: string;
        readonly label: string;
        readonly serverConfig: {
          readonly settings: { readonly botsEnabled: boolean; readonly environmentIcon: string };
          readonly environment: { readonly platform: { readonly machine: string } };
        };
      }[],
      selectedTargets: [] as readonly {
        readonly environmentId: string;
        readonly label: string;
        readonly serverConfig: {
          readonly settings: { readonly botsEnabled: boolean; readonly environmentIcon: string };
          readonly environment: { readonly platform: { readonly machine: string } };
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
  },
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  Image: () => null,
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
  }: {
    readonly children?: ReactNode;
    readonly onPress?: () => void;
    readonly accessibilityLabel?: string;
  }) => (
    <button type="button" aria-label={accessibilityLabel} onClick={onPress}>
      {children}
    </button>
  ),
  useColorScheme: () => "light",
  View: Children,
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
  useNavigation: () => ({ navigate: mocks.navigate }),
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { readonly children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/EnvironmentMachineSymbol", () => ({
  EnvironmentMachineSymbol: () => null,
}));
vi.mock("../../components/ui/ListRow", () => ({
  ListRow: ({
    label,
    description,
    onPress,
  }: {
    readonly label: string;
    readonly description?: string;
    readonly onPress: () => void;
  }) => (
    <div>
      <button type="button" onClick={onPress}>
        {label}
      </button>
      {description ? <span>{description}</span> : null}
    </div>
  ),
}));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: Children }));
vi.mock("./components/SettingsScreen", () => ({
  SettingsScreen: ({
    children,
    menus,
  }: {
    readonly children?: ReactNode;
    readonly menus?: readonly ({
      readonly items: readonly {
        readonly id: string;
        readonly title?: string;
        readonly disabled?: boolean;
        readonly onPress?: () => void;
      }[];
    } | null)[];
  }) => (
    <div>
      {(menus ?? [])
        .flatMap((menu) => menu?.items ?? [])
        .map((item) =>
          item.title && item.onPress ? (
            <button
              key={item.id}
              type="button"
              disabled={Boolean(item.disabled)}
              onClick={item.onPress}
            >
              {item.title}
            </button>
          ) : null,
        )}
      {children}
    </div>
  ),
}));
vi.mock("./components/SettingsSection", () => ({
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
vi.mock("./components/SettingsSwitchRow", () => ({
  SettingsSwitchRow: ({
    label,
    value,
    onValueChange,
  }: {
    readonly label: string;
    readonly value: boolean;
    readonly onValueChange: (value: boolean) => void;
  }) => (
    <button type="button" aria-pressed={value} onClick={() => onValueChange(!value)}>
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
  useProjects: () => [],
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: () => ({ data: null, error: null, refresh: mocks.refresh }),
}));
vi.mock("../../state/preferences", () => ({
  mobilePreferencesAtom: Atom.make(() =>
    AsyncResult.success({ showBotsInSidebar: mocks.showBotsInSidebar }),
  ),
  saveMobilePreferences: { kind: "saveMobilePreferences" },
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: { updateSettings: { kind: "updateSettings" } },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: { readonly kind?: string }) =>
    command?.kind === "saveMobilePreferences" ? mocks.savePreferences : vi.fn(),
}));
vi.mock("../../state/session", () => ({
  readEnvironmentScope: () => true,
  useEnvironmentScope: () => true,
}));

import { appAtomRegistry } from "../../state/atom-registry";
import { SettingsBotsRouteScreen } from "./SettingsBotsRouteScreen";

function target(environmentId: string, label: string) {
  return {
    environmentId,
    label,
    serverConfig: {
      settings: { botsEnabled: false, environmentIcon: "local" },
      environment: { platform: { machine: "local" } },
    },
  };
}

let root: Root;
let container: HTMLDivElement;

function render() {
  act(() =>
    root.render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <SettingsBotsRouteScreen />
      </RegistryContext.Provider>,
    ),
  );
}

function button(label: string): HTMLButtonElement {
  const match = Array.from(container.querySelectorAll("button")).find(
    (element) => element.textContent === label,
  );
  if (!match) throw new Error(`Missing button: ${label}`);
  return match;
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  root = createRoot(container);
  mocks.navigate.mockReset();
  mocks.refresh.mockReset();
  mocks.savePreferences.mockReset();
  mocks.showBotsInSidebar = true;
  mocks.filter = {
    availableTargets: [target("environment-a", "Environment A")],
    selectedTargets: [target("environment-a", "Environment A")],
    selectedProjectKey: null,
    projectGroups: [],
  };
});

afterEach(() => {
  act(() => root.unmount());
});

describe("bots screen navigation", () => {
  it("opens bot groups from the Bots screen", () => {
    render();

    act(() => button("Bot groups").click());
    expect(mocks.navigate).toHaveBeenCalledWith("SettingsBotGroups");
  });

  it("toggles Show Bots in sidebar preference", () => {
    render();

    act(() => button("Show Bots in sidebar").click());
    expect(mocks.savePreferences).toHaveBeenCalledWith({ showBotsInSidebar: false });
  });
});

describe("bots screen add bot menu", () => {
  it("disables add bot actions when no environment is selected", () => {
    mocks.filter = { ...mocks.filter, selectedTargets: [] };
    render();

    expect(button("Create from template").disabled).toBe(true);
    expect(button("Import bot folder").disabled).toBe(true);
    expect(container.textContent).toContain("No environments match these filters.");
    act(() => button("Create from template").click());
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it("disables add bot actions when the project filter excludes every selected environment", () => {
    mocks.filter = {
      ...mocks.filter,
      selectedProjectKey: "other-project",
      projectGroups: [
        {
          key: "other-project",
          members: [{ project: { environmentId: "environment-b", id: "other-project" } }],
        },
      ],
    };
    render();

    expect(button("Create from template").disabled).toBe(true);
    expect(button("Import bot folder").disabled).toBe(true);
  });

  it("navigates to creation screens when the filtered selection is available", () => {
    render();

    expect(button("Create from template").disabled).toBe(false);
    act(() => button("Create from template").click());
    expect(mocks.navigate).toHaveBeenCalledWith("SettingsBotTemplates");
    act(() => button("Import bot folder").click());
    expect(mocks.navigate).toHaveBeenCalledWith("SettingsBotImport");
  });
});

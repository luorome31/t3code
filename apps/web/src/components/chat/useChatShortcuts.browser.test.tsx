import {
  EnvironmentId,
  MessageId,
  ThreadId,
  type KeybindingCommand,
  type ResolvedKeybindingsConfig,
} from "@t3tools/contracts";
import { useEffect, useState } from "react";
import { expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { surfaceShortcutKey } from "~/lib/surfaceShortcutKey";
import { render } from "../../../test/render";
import type { ChatComposerHandle } from "./ChatComposer";
import { useAssistantCitationTarget } from "./useAssistantCitationTarget";
import { useChatShortcuts } from "./useChatShortcuts";

const shortcutContext = {
  terminalFocus: false,
  terminalOpen: false,
  previewFocus: false,
  previewOpen: false,
  isWeb: true,
  isDesktop: false,
  modelPickerOpen: false,
};

const focusOnMount = (element: HTMLElement | null) => element?.focus();

// Stands in for the right panel's launcher, which needs the whole app around it. Like the
// real one it takes focus, advertises its letters in `data-surface-launcher-keys`, and
// claims one from its own window capture listener unless the key was already handled.
function Launcher(props: { keys: string; received: string[] }) {
  useEffect(() => {
    const claim = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const key = surfaceShortcutKey(event);
      if (key === null || !props.keys.toLowerCase().includes(key)) return;
      event.preventDefault();
      props.received.push(event.key);
    };
    window.addEventListener("keydown", claim, true);
    return () => window.removeEventListener("keydown", claim, true);
  }, [props.keys, props.received]);
  return (
    <div
      ref={focusOnMount}
      tabIndex={0}
      aria-label="Open a surface"
      data-surface-launcher-keys={props.keys}
    />
  );
}

const stopBindings = DEFAULT_RESOLVED_KEYBINDINGS.filter(
  (binding) => binding.command === "thread.stop",
);

// The chat's shortcut listener registers when the chat mounts, so a launcher that opens
// later registers after it. Tests mount the chat first and add the launcher by rerendering.
function Chat(props: {
  disabled?: boolean;
  composerKeys: string[];
  launcher?: { keys: string; received: string[] };
  stops?: string[];
  findCloses?: string[];
}) {
  useChatShortcuts({
    enabled: !props.disabled,
    keybindings: stopBindings,
    scriptKeybindings: [],
    getShortcutContext: (target) => {
      const composer = target instanceof HTMLTextAreaElement;
      return {
        ...shortcutContext,
        composerFocus: composer,
        composerEmpty: composer && !target.value,
      };
    },
    threadFindActive: props.findCloses !== undefined,
    // Type-to-focus only calls insertTextAtEnd, so the stand-in composer implements just that.
    composerRef: {
      current: {
        insertTextAtEnd: (key: string) => {
          props.composerKeys.push(key);
          return true;
        },
      } as Partial<ChatComposerHandle> as ChatComposerHandle,
    },
    branchToolbarRef: { current: null },
    closeThreadFind: () => {
      props.findCloses?.push("main");
    },
    commands: props.stops ? { "thread.stop": () => void props.stops?.push("main") } : {},
    fallback: () => undefined,
  });
  return props.launcher ? <Launcher {...props.launcher} /> : null;
}

// router: false because the chat shortcuts and the launcher stand-in never navigate.
const options = { router: false } as const;

it("leaves the launcher's letters to the launcher, in either case", async () => {
  const composerKeys: string[] = [];
  const received: string[] = [];
  await using screen = await render(<Chat composerKeys={composerKeys} />, options);
  await screen.rerender(<Chat composerKeys={composerKeys} launcher={{ keys: "BT", received }} />);

  await userEvent.keyboard("tT");

  expect(received).toEqual(["t", "T"]);
  expect(composerKeys).toEqual([]);
});

it("still types other letters into the composer while the launcher is open", async () => {
  const composerKeys: string[] = [];
  const received: string[] = [];
  await using screen = await render(<Chat composerKeys={composerKeys} />, options);
  await screen.rerender(<Chat composerKeys={composerKeys} launcher={{ keys: "BT", received }} />);

  await userEvent.keyboard("a");

  expect(composerKeys).toEqual(["a"]);
  expect(received).toEqual([]);
});

it("leaves a non-Latin launcher letter to the launcher by its physical key", async () => {
  const composerKeys: string[] = [];
  const received: string[] = [];
  await using screen = await render(<Chat composerKeys={composerKeys} />, options);
  await screen.rerender(<Chat composerKeys={composerKeys} launcher={{ keys: "BT", received }} />);

  // Playwright cannot press a key its US layout lacks, so send what a Ukrainian T key sends.
  const event = new KeyboardEvent("keydown", {
    key: "\u0435",
    code: "KeyT",
    bubbles: true,
    cancelable: true,
  });
  (document.activeElement ?? document.body).dispatchEvent(event);

  expect(composerKeys).toEqual([]);
  expect(received).toEqual(["\u0435"]);
});

it.each([
  { key: "b", code: "KeyN", composer: [], launcher: ["b"] },
  { key: "x", code: "KeyB", composer: ["x"], launcher: [] },
  { key: "è", code: "KeyT", composer: ["è"], launcher: [] },
])("routes $key on $code by the typed letter", async ({ key, code, composer, launcher }) => {
  const composerKeys: string[] = [];
  const received: string[] = [];
  await using screen = await render(<Chat composerKeys={composerKeys} />, options);
  await screen.rerender(<Chat composerKeys={composerKeys} launcher={{ keys: "BT", received }} />);

  const event = new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true });
  (document.activeElement ?? document.body).dispatchEvent(event);

  expect(composerKeys).toEqual(composer);
  expect(received).toEqual(launcher);
});

const ctrlShift = (key: string, command: KeybindingCommand) => ({
  command,
  shortcut: { key, metaKey: false, ctrlKey: true, shiftKey: true, altKey: false, modKey: false },
});
const sideChatKeybindings: ResolvedKeybindingsConfig = [
  ctrlShift("m", "modelPicker.toggle"),
  ctrlShift("x", "thread.stop"),
];

// A side chat in the main chat's panel: no window listeners, only its composer's own chords.
function SideChat(props: { toggles: string[]; stops: string[] }) {
  const [composerElement, setComposerElement] = useState<HTMLDivElement | null>(null);
  useChatShortcuts({
    enabled: false,
    embedded: true,
    composerElement,
    keybindings: sideChatKeybindings,
    scriptKeybindings: [],
    getShortcutContext: () => shortcutContext,
    threadFindActive: false,
    composerRef: {
      current: {
        toggleModelPicker: () => props.toggles.push("model"),
      } as Partial<ChatComposerHandle> as ChatComposerHandle,
    },
    branchToolbarRef: { current: null },
    closeThreadFind: () => {},
    commands: { "thread.stop": () => void props.stops.push("stop") },
    fallback: () => undefined,
  });
  return (
    <>
      <div ref={setComposerElement}>
        <textarea aria-label="Side chat composer" />
      </div>
      <textarea aria-label="Main composer" />
    </>
  );
}

it("runs a side chat's composer chords only from its composer, and never thread commands", async () => {
  const toggles: string[] = [];
  const stops: string[] = [];
  await using screen = await render(<SideChat toggles={toggles} stops={stops} />, options);

  await userEvent.click(screen.getByLabelText("Side chat composer"));
  await userEvent.keyboard("{Control>}{Shift>}MX{/Shift}{/Control}");
  await userEvent.click(screen.getByLabelText("Main composer"));
  await userEvent.keyboard("{Control>}{Shift>}M{/Shift}{/Control}");

  expect(toggles).toEqual(["model"]);
  expect(stops).toEqual([]);
});

const ctrlAlt = (key: string, command: KeybindingCommand) => ({
  command,
  shortcut: { key, metaKey: false, ctrlKey: true, shiftKey: false, altKey: true, modKey: false },
});

// The main chat's window listener while focus sits in a side chat pane in its right panel.
function ChatWithSideChatPane(props: { ran: string[] }) {
  useChatShortcuts({
    enabled: true,
    keybindings: [
      ctrlAlt("b", "rightPanel.toggle"),
      ctrlAlt("k", "rightPanel.close"),
      ctrlShift("x", "thread.stop"),
    ],
    scriptKeybindings: [],
    getShortcutContext: () => shortcutContext,
    threadFindActive: false,
    composerRef: {
      current: {
        insertTextAtEnd: (key: string) => {
          props.ran.push(`typed ${key}`);
          return true;
        },
      } as Partial<ChatComposerHandle> as ChatComposerHandle,
    },
    branchToolbarRef: { current: null },
    closeThreadFind: () => {},
    commands: {
      "rightPanel.toggle": () => void props.ran.push("toggle"),
      "rightPanel.close": () => void props.ran.push("close"),
      "thread.stop": () => void props.ran.push("stop"),
    },
    fallback: () => undefined,
  });
  return (
    <div data-side-chat-pane>
      <div role="region" aria-label="Conversation" tabIndex={0}>
        A side chat message
      </div>
      <textarea aria-label="Message Side chat" />
    </div>
  );
}

it("runs right panel commands from inside a side chat pane, but not thread commands", async () => {
  const ran: string[] = [];
  await using screen = await render(<ChatWithSideChatPane ran={ran} />, options);

  await userEvent.click(screen.getByLabelText("Message Side chat"));
  await userEvent.keyboard("{Control>}{Alt>}BK{/Alt}{/Control}");
  await userEvent.keyboard("{Control>}{Shift>}X{/Shift}{/Control}");
  await userEvent.click(screen.getByRole("region", { name: "Conversation" }));
  await userEvent.keyboard("{Control>}{Alt>}B{/Alt}{/Control}");
  await userEvent.keyboard("q");

  expect(ran).toEqual(["toggle", "close", "toggle"]);
});

it("runs bare Escape stop only after inner Escape dismissals decline it", async () => {
  const stops: string[] = [];
  const findCloses: string[] = [];
  const props = { composerKeys: [], stops };
  await using screen = await render(
    <>
      <Chat {...props} />
      <button type="button" onKeyDown={(event) => event.preventDefault()}>
        Action
      </button>
    </>,
    options,
  );
  await userEvent.click(screen.getByRole("button", { name: "Action" }));
  await userEvent.keyboard("{Escape}");
  expect(stops).toEqual([]);

  await screen.rerender(<Chat {...props} />);
  window.addEventListener(
    "keydown",
    (event) => {
      event.preventDefault();
      event.stopPropagation();
    },
    { capture: true, once: true },
  );
  await userEvent.keyboard("{Escape}");
  expect(stops).toEqual([]);

  await screen.rerender(
    <>
      <Chat {...props} />
      <div data-composer-stash-drawer="true" />
    </>,
  );
  await userEvent.keyboard("{Escape}");
  expect(stops).toEqual([]);

  await screen.rerender(<Chat {...props} findCloses={findCloses} />);
  await userEvent.keyboard("{Escape}");
  expect(findCloses).toEqual(["main"]);
  expect(stops).toEqual([]);

  await screen.rerender(
    <>
      <Chat {...props} />
      <textarea aria-label="Composer" />
    </>,
  );
  await userEvent.keyboard("{Escape}");
  expect(stops).toEqual(["main"]);
  const composer = screen.getByLabelText("Composer");
  await userEvent.click(composer);
  await userEvent.keyboard("{Escape}");
  expect(stops).toEqual(["main", "main"]);
  await composer.fill("draft");
  await userEvent.keyboard("{Escape}");
  expect(stops).toEqual(["main", "main"]);
});

it("ignores threadFindActive on a disabled shortcut host when checking bare Escape stop", async () => {
  const stops: string[] = [];
  await using _screen = await render(
    <>
      <Chat composerKeys={[]} disabled findCloses={[]} />
      <Chat composerKeys={[]} stops={stops} />
    </>,
    options,
  );
  await userEvent.keyboard("{Escape}");
  expect(stops).toEqual(["main"]);
});

const citationRequest = {
  key: "k1",
  citation: {
    version: 1,
    environmentId: EnvironmentId.make("env-1"),
    threadId: ThreadId.make("thread-1"),
    messageId: MessageId.make("msg-1"),
    text: "quoted answer",
    start: 0,
    end: 13,
    prefix: "",
    suffix: "",
  },
} as const;

function Citation(props: { active: boolean; stops: string[]; findCloses?: string[] }) {
  const { target, positioning, onListLoad } = useAssistantCitationTarget({
    request: props.active ? citationRequest : null,
    phase: props.active ? { _tag: "ready", rowId: "row-1" } : null,
    viewport: null,
    onManualNavigation: () => {},
  });
  return (
    <>
      <Chat
        composerKeys={[]}
        stops={props.stops}
        {...(props.findCloses !== undefined ? { findCloses: props.findCloses } : {})}
      />
      <button type="button" onClick={onListLoad}>
        Load list
      </button>
      <button type="button" onClick={target?.onComplete}>
        {target && !positioning ? "Highlighted" : "Complete citation"}
      </button>
    </>
  );
}

it("consumes bare Escape when dismissing a live citation before stopping the run", async () => {
  const stops: string[] = [];
  await using screen = await render(<Citation active={false} stops={stops} />, options);
  await userEvent.click(screen.getByRole("button", { name: "Load list" }));
  await userEvent.click(screen.getByRole("button", { name: "Complete citation" }));
  await screen.rerender(<Citation active stops={stops} />);
  await userEvent.keyboard("{Enter}");
  const highlight = screen.getByRole("button", { name: "Highlighted" });
  await expect.element(highlight).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(highlight).not.toBeInTheDocument();
  expect(stops).toEqual([]);
  await userEvent.keyboard("{Escape}");
  expect(stops).toEqual(["main"]);
});

it("closes thread find before dismissing a citation or stopping the run", async () => {
  const stops: string[] = [];
  const findCloses: string[] = [];
  await using screen = await render(
    <>
      <Citation active={false} stops={stops} findCloses={findCloses} />
      <div data-thread-find-bar="true" />
    </>,
    options,
  );
  await userEvent.click(screen.getByRole("button", { name: "Load list" }));
  await userEvent.click(screen.getByRole("button", { name: "Complete citation" }));
  await screen.rerender(
    <>
      <Citation active stops={stops} findCloses={findCloses} />
      <div data-thread-find-bar="true" />
    </>,
  );
  await userEvent.keyboard("{Enter}");
  const highlight = screen.getByRole("button", { name: "Highlighted" });
  await expect.element(highlight).toBeVisible();

  await userEvent.keyboard("{Escape}");
  expect(findCloses).toEqual(["main"]);
  await expect.element(highlight).toBeVisible();
  expect(stops).toEqual([]);

  await screen.rerender(<Citation active stops={stops} />);
  await userEvent.keyboard("{Escape}");
  await expect.element(highlight).not.toBeInTheDocument();
  expect(stops).toEqual([]);
  await userEvent.keyboard("{Escape}");
  expect(stops).toEqual(["main"]);
});

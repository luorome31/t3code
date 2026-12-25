import {
  ASSISTANT_CITATION_MAX_TEXT_LENGTH,
  type AssistantCitation,
} from "@t3tools/contracts/assistantCitations";
import { MessageId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { msg, useGT, useMessages } from "gt-react";
import {
  MessageCircleMoreIcon,
  MessagesSquareIcon,
  QuoteIcon,
  Volume2Icon,
} from "lucide-react";
import {
  type MouseEvent,
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { resolveShortcutCommand, type ShortcutMatchContext } from "~/keybindings";
import type { HighlightColor } from "~/highlightStore";
import {
  MAX_HIGHLIGHTS_PER_THREAD,
  MAX_HIGHLIGHT_TEXT_LENGTH,
  readThreadHighlights,
  sameHighlightSelector,
  useHighlightStore,
} from "~/highlightStore";
import {
  captureAssistantTextSelection,
  type AssistantCitationSourceAnchor,
} from "~/lib/assistantTextSelection";
import { isEditableFocused } from "~/lib/editableFocus";
import { messageHighlightCitation } from "~/lib/highlightCitation";
import { topmostHighlightHitAt } from "~/lib/highlightHitTargets";
import { useOwnerWindow } from "~/lib/ownerWindow";
import {
  isSelectionRangeVisible,
  observeSelectionActions,
  resolveSelectionActionPosition,
  resolveSelectionToolbarMaxWidth,
  resolveSelectionToolbarPosition,
  type SelectionActionPoint,
  type SelectionPoint,
} from "~/lib/selectionActions";
import { selectedSmalltalkAtom, smalltalkEnvironment } from "../../state/smalltalk";
import { primaryServerKeybindingsAtom, serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useRightPanelStore } from "../../rightPanelStore";
import { HighlightContextActions } from "../highlights/HighlightContextActions";
import { HighlightNoteMarkers } from "../highlights/HighlightNoteMarkers";
import {
  HighlightNoteSurface,
  highlightNoteTarget,
  useHighlightNoteGuard,
  type HighlightNoteTarget,
} from "../highlights/HighlightNoteSurface";
import { HighlightToolbarActions } from "../highlights/HighlightToolbarActions";
import { Button } from "../ui/button";
import { usePortalContainer } from "../ui/portal-container";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { BackgroundThreadContext, HiddenThreadContext } from "./backgroundThread";

interface ClickedHighlight {
  readonly id: string;
  readonly range: Range;
  readonly position: SelectionActionPoint;
}

export function AssistantSelectionToolbar({
  viewport,
  isWorking = false,
  threadRef,
  onCite,
  onInsertNote,
  getShortcutContext,
  onAskInSideChat,
  readFromHere,
}: {
  viewport: HTMLElement | null;
  isWorking?: boolean;
  threadRef: ScopedThreadRef;
  onCite?: (citation: AssistantCitation, sourceAnchor: AssistantCitationSourceAnchor) => boolean;
  onInsertNote?: ((citation: AssistantCitation) => boolean) | undefined;
  getShortcutContext?: ((target?: EventTarget | null) => ShortcutMatchContext) | undefined;
  /** Starts a side chat whose unsent draft cites the selection; false keeps the selection. */
  onAskInSideChat?: (citation: AssistantCitation) => boolean;
  /** Reads a reply aloud from the start of the selection. */
  readFromHere?: {
    readonly canRead: (messageId: MessageId) => boolean;
    readonly read: (messageId: MessageId, node: Node, offset: number) => void;
  };
}) {
  const [selection, setSelection] = useState<{
    citation: AssistantCitation;
    placement: Pick<
      Parameters<typeof resolveSelectionToolbarPosition>[0],
      "bounds" | "selection" | "anchorLeft" | "release"
    >;
    sourceAnchor: AssistantCitationSourceAnchor;
    existingHighlightId: string | null;
    excerptSource: boolean;
  } | null>(null);
  const [clickedHighlight, setClickedHighlight] = useState<ClickedHighlight | null>(null);
  const noteGuard = useHighlightNoteGuard();
  const [noteTarget, setNoteTarget] = useState<HighlightNoteTarget | null>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const citeButtonRef = useRef<HTMLButtonElement>(null);
  const actionsRef = useRef<ReturnType<typeof observeSelectionActions> | null>(null);
  const backgroundThread = use(BackgroundThreadContext);
  const hiddenThread = use(HiddenThreadContext);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const gt = useGT();
  const messages = useMessages();
  const view = useOwnerWindow();
  const portalContainer = usePortalContainer();
  const { environmentId, threadId } = threadRef;
  const threadKey = scopedThreadKey(threadRef);
  const activeId = noteTarget?.id ?? clickedHighlight?.id;
  const activeHighlight = useHighlightStore((state) =>
    activeId === undefined
      ? undefined
      : state.byThreadKey[threadKey]?.find((highlight) => highlight.id === activeId),
  );
  const smalltalkConfig = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const smalltalkAllowed = useAtomValue(smalltalkEnvironment.mutate.permissionAtom(environmentId));
  const smalltalkMutate = useAtomCommand(smalltalkEnvironment.mutate);
  const selectSmalltalk = useAtomSet(selectedSmalltalkAtom(threadKey));
  const [smalltalkBusy, setSmalltalkBusy] = useState(false);
  const smalltalkSupported =
    smalltalkConfig?.environment.capabilities.smalltalk === true &&
    smalltalkConfig.environment.capabilities.smalltalkExcerptSource === true &&
    smalltalkAllowed;

  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    const toolbar = toolbarRef.current;
    if (!toolbar || event.isComposing || event.defaultPrevented) return;
    const citeButton = citeButtonRef.current;
    if (citeButton && !citeButton.disabled) {
      const context = getShortcutContext?.(event.target) ?? {
        editableFocus: isEditableFocused(event.target),
      };
      if (
        resolveShortcutCommand(event, keybindings, { context }) === "chat.citeSelection" &&
        // Screen readers can select reply text while focus stays in the composer.
        (!context.editableFocus ||
          (viewport !== null && captureAssistantTextSelection(viewport, view.getSelection())))
      ) {
        event.preventDefault();
        event.stopPropagation();
        citeButton.click();
        return;
      }
    }
    if (
      backgroundThread ||
      toolbar.contains(event.target as Node) ||
      event.key !== "Tab" ||
      event.shiftKey ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    ) {
      return;
    }
    const action = toolbar.querySelector<HTMLButtonElement>("button:enabled");
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    action.focus({ preventScroll: true });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the toolbar DOM node and places it beside the selection before paint; its size follows the actions shown
  useLayoutEffect(() => {
    const toolbar = toolbarRef.current;
    if (!toolbar || !selection) return;
    const viewportSize = { width: view.innerWidth, height: view.innerHeight };
    // Set before measuring: a narrow timeline wraps the actions, which changes the height, and
    // an earlier position near the right edge would wrap them sooner.
    toolbar.style.left = "0px";
    toolbar.style.maxWidth = `${resolveSelectionToolbarMaxWidth({ bounds: selection.placement.bounds, viewport: viewportSize })}px`;
    const position = resolveSelectionToolbarPosition({
      ...selection.placement,
      release: onCite ? (selection.placement.release ?? null) : null,
      size: { width: toolbar.offsetWidth, height: toolbar.offsetHeight },
      viewport: viewportSize,
    });
    toolbar.style.left = `${position.x}px`;
    toolbar.style.top = `${position.y}px`;
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the working row can move the selection without a scroll or selectionchange
  useEffect(() => {
    if (!isWorking && toolbarRef.current) actionsRef.current?.selectionChanged();
  }, [isWorking]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to document selectionchange and keydown to track text selections in the viewport
  useEffect(() => {
    if (!viewport) return;
    const clear = () => {
      setSelection(null);
      setClickedHighlight(null);
    };
    // A plain click has no selection of its own, so it acts on the painted highlight under it.
    const clickHighlight = (pointer: SelectionActionPoint): { id: string; range: Range } | null => {
      const hit = topmostHighlightHitAt(viewport, pointer.x, pointer.y);
      if (hit === null) return null;
      const highlight = readThreadHighlights({ environmentId, threadId }).find(
        (candidate) => candidate.id === hit.id && candidate.source.kind === "assistant-message",
      );
      return highlight === undefined ? null : { id: hit.id, range: hit.range };
    };
    const update = (
      pointer: SelectionPoint | null,
      clicked: ReturnType<typeof clickHighlight> | null,
    ) => {
      const nativeSelection = view.getSelection();
      const captured = captureAssistantTextSelection(viewport, nativeSelection);
      const messageId = captured?.source.dataset.assistantCitationSource;
      if (!captured || !messageId) {
        if (
          pointer !== null &&
          clicked !== null &&
          (nativeSelection === null || nativeSelection.isCollapsed)
        ) {
          setSelection(null);
          setClickedHighlight({
            id: clicked.id,
            range: clicked.range,
            position: resolveSelectionActionPosition({
              bounds: viewport.getBoundingClientRect(),
              selectionRect: null,
              pointer,
              viewport: { width: view.innerWidth, height: view.innerHeight },
            }),
          });
          return;
        }
        clear();
        return;
      }
      const rect = captured.range.getBoundingClientRect();
      const viewportRect = viewport.getBoundingClientRect();
      if (!isSelectionRangeVisible(captured.range, viewport)) {
        clear();
        return;
      }
      const existingHighlightId =
        readThreadHighlights({ environmentId, threadId }).find(
          (highlight) =>
            highlight.source.kind === "assistant-message" &&
            highlight.source.messageId === messageId &&
            sameHighlightSelector(highlight.selector, captured.selector),
        )?.id ?? null;
      setClickedHighlight(null);
      setSelection({
        sourceAnchor: { source: captured.source, range: captured.range, viewport },
        citation: {
          version: 1,
          environmentId,
          threadId,
          messageId: MessageId.make(messageId),
          ...captured.selector,
        },
        existingHighlightId,
        excerptSource: captured.source.dataset.assistantExcerptSource === "true",
        placement: {
          bounds: viewportRect,
          selection: rect,
          // The message's own edge, so selections without a release point share one column.
          anchorLeft: captured.source.getBoundingClientRect().left,
          release: pointer,
        },
      });
    };
    const actions = observeSelectionActions({
      element: viewport,
      getActionElement: () => toolbarRef.current,
      restoreAfterScroll: true,
      resolveClickTarget: clickHighlight,
      immediateMultiClick: true,
      onSelection: update,
      onDismiss: clear,
    });
    actionsRef.current = actions;
    // Cite belongs to whichever visible timeline owns the selection; Tab stays foreground-only.
    if (!hiddenThread) view.document.addEventListener("keydown", handleKeyDown, true);
    view.document.addEventListener("selectionchange", actions.selectionChanged);
    return () => {
      view.document.removeEventListener("keydown", handleKeyDown, true);
      view.document.removeEventListener("selectionchange", actions.selectionChanged);
      actions.dispose();
      actionsRef.current = null;
    };
  }, [hiddenThread, threadRef, view, viewport]);

  const highlightSupported =
    typeof CSS !== "undefined" && Boolean(CSS.highlights) && typeof Highlight !== "undefined";
  const dismiss = () => {
    actionsRef.current?.cancel();
    setSelection(null);
    setClickedHighlight(null);
  };
  const clearSelection = () => {
    view.getSelection()?.removeAllRanges();
    dismiss();
  };
  type Selection = NonNullable<typeof selection>;
  const renderSelection = (selection: Selection) => {
    const citeTooLong = selection.citation.text.length > ASSISTANT_CITATION_MAX_TEXT_LENGTH;
    const highlightTooLong = selection.citation.text.length > MAX_HIGHLIGHT_TEXT_LENGTH;
    const cite = (event: MouseEvent<HTMLButtonElement>) => {
      if (!onCite) return false;
      let { sourceAnchor } = selection;
      // Keyboard activation reports detail 0. Keep the editor clear of a tapping finger.
      if (
        event.detail > 0 &&
        !("pointerType" in event.nativeEvent && event.nativeEvent.pointerType === "touch")
      ) {
        const source = sourceAnchor.source.getBoundingClientRect();
        sourceAnchor = {
          ...sourceAnchor,
          clickedAt: { x: event.clientX - source.left, y: event.clientY - source.top },
        };
      }
      if (citeTooLong || !onCite(selection.citation, sourceAnchor)) return false;
      clearSelection();
      return true;
    };
    const removeHighlight = () => {
      if (!selection.existingHighlightId) return;
      const selectionThreadRef: ScopedThreadRef = {
        environmentId: selection.citation.environmentId,
        threadId: selection.citation.threadId,
      };
      useHighlightStore
        .getState()
        .removeHighlights(selectionThreadRef, [selection.existingHighlightId]);
      clearSelection();
    };
    const addHighlight = (color: HighlightColor) => {
      if (highlightTooLong) return;
      const selectionThreadRef: ScopedThreadRef = {
        environmentId: selection.citation.environmentId,
        threadId: selection.citation.threadId,
      };
      if (scopedThreadKey(selectionThreadRef) !== threadKey) return;
      const result = useHighlightStore.getState().addHighlight(selectionThreadRef, {
        source: { kind: "assistant-message", messageId: selection.citation.messageId },
        selector: {
          text: selection.citation.text,
          start: selection.citation.start,
          end: selection.citation.end,
          prefix: selection.citation.prefix,
          suffix: selection.citation.suffix,
        },
        color,
      });
      if (!result.ok) {
        toastManager.add({
          type: "warning",
          title:
            result.reason === "too_long"
              ? gt`Selection is too long to highlight`
              : result.reason === "limit"
                ? gt`Highlight limit reached (${MAX_HIGHLIGHTS_PER_THREAD} per thread). Remove a highlight to add another.`
                : result.reason === "storage"
                  ? gt`Could not save this highlight`
                  : gt`This text is already highlighted`,
        });
        return;
      }
      clearSelection();
    };
    const explainTooLong = selection.citation.text.length > ASSISTANT_CITATION_MAX_TEXT_LENGTH;
    const explainLabel = explainTooLong
      ? gt`Selection is too long to explain`
      : gt`Explain selection in plain language`;
    const explainSelection = () => {
      if (explainTooLong || !smalltalkSupported || !selection.excerptSource) return;
      setSmalltalkBusy(true);
      void smalltalkMutate({
        environmentId,
        input: {
          action: "create",
          threadId,
          source: {
            kind: "excerpt",
            messageId: selection.citation.messageId,
            text: selection.citation.text,
            start: selection.citation.start,
            end: selection.citation.end,
            prefix: selection.citation.prefix,
            suffix: selection.citation.suffix,
          },
        },
      })
        .then((result) => {
          if (result._tag === "Failure") {
            // The selection stays so the action can be retried.
            toastManager.add({
              type: "warning",
              title: gt`Could not create this explanation`,
              description:
                thrownErrorMessage(squashAtomCommandFailure(result), messages) ?? messages(msg`Try again.`),
            });
            return;
          }
          if (result.value) {
            selectSmalltalk(result.value.id);
            useRightPanelStore.getState().open(threadRef, "smalltalk");
            clearSelection();
          }
        })
        .finally(() => setSmalltalkBusy(false));
    };
    const askInSideChat = () => {
      if (citeTooLong || !onAskInSideChat?.(selection.citation)) return;
      clearSelection();
    };
    const { messageId } = selection.citation;
    const readable = readFromHere?.canRead(messageId) === true;
    const read = () => {
      const { range } = selection.sourceAnchor;
      readFromHere?.read(messageId, range.startContainer, range.startOffset);
      clearSelection();
    };
    return createPortal(
      <div
        ref={toolbarRef}
        role="group"
        aria-label={gt`Selection actions`}
        className="fixed z-50 flex max-w-[calc(100vw-1rem)] flex-wrap items-center gap-1"
        onPointerDown={(event) => event.preventDefault()}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Escape" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            dismiss();
          }
        }}
      >
        {onCite ? (
          <Button
            ref={citeButtonRef}
            type="button"
            size="xs"
            variant="glass"
            disabled={citeTooLong}
            data-assistant-cite-action={
              hiddenThread ? undefined : citeTooLong ? "disabled" : "enabled"
            }
            aria-label={
              citeTooLong ? gt`Selection is too long to cite` : gt`Cite selection in composer`
            }
            onClick={cite}
          >
            <QuoteIcon aria-hidden="true" className="size-3.5" />
            {citeTooLong
              ? gt`Shorten selection`
              : gt({ context: "verb, button that quotes the selected text" })`Cite`}
          </Button>
        ) : null}
        <HighlightToolbarActions
          threadRef={threadRef}
          supported={highlightSupported}
          tooLong={highlightTooLong}
          hasExistingHighlight={selection.existingHighlightId !== null}
          onAdd={addHighlight}
          onRemove={removeHighlight}
        />
        {onAskInSideChat ? (
          <Button
            type="button"
            size="xs"
            variant="glass"
            disabled={citeTooLong}
            aria-label={gt`Ask in side chat`}
            onClick={askInSideChat}
          >
            <MessagesSquareIcon aria-hidden="true" className="size-3.5" />
            {gt`Ask in side chat`}
          </Button>
        ) : null}
        {readable ? (
          <Button
            type="button"
            size="xs"
            variant="glass"
            aria-label={gt`Read from here`}
            onClick={read}
          >
            <Volume2Icon aria-hidden="true" className="size-3.5" />
            {gt`Read from here`}
          </Button>
        ) : null}
        {smalltalkSupported && selection.excerptSource ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="xs"
                  variant="glass"
                  aria-label={explainLabel}
                  disabled={explainTooLong || smalltalkBusy}
                  onClick={explainSelection}
                />
              }
            >
              <MessageCircleMoreIcon aria-hidden="true" className="size-3.5" />
            </TooltipTrigger>
            <TooltipPopup>{explainLabel}</TooltipPopup>
          </Tooltip>
        ) : null}
      </div>,
      portalContainer ?? view.document.body,
    );
  };
  const openNotes = (id: string, trigger: HTMLElement) => {
    if (noteTarget?.id === id || !noteGuard.canLeave()) return;
    dismiss();
    setNoteTarget(highlightNoteTarget(id, trigger));
  };
  const renderClickedHighlight = () => {
    const clicked = clickedHighlight;
    if (!clicked || !activeHighlight || !viewport) return null;
    const cite = () => {
      const citation = messageHighlightCitation(threadRef, activeHighlight);
      if (!citation || citation.text.length > ASSISTANT_CITATION_MAX_TEXT_LENGTH) return false;
      const start = clicked.range.startContainer;
      const source = (
        start.nodeType === Node.ELEMENT_NODE ? (start as Element) : start.parentElement
      )?.closest<HTMLElement>("[data-assistant-citation-source]");
      if (!source || !onCite?.(citation, { source, range: clicked.range, viewport })) return false;
      dismiss();
      return true;
    };
    return (
      <HighlightContextActions
        key={clicked.id}
        highlight={activeHighlight}
        threadRef={threadRef}
        position={clicked.position}
        viewport={viewport}
        toolbarRef={toolbarRef}
        onCite={onCite ? cite : undefined}
        onNotes={(trigger) => openNotes(clicked.id, trigger)}
        onRemove={() => {
          useHighlightStore.getState().removeHighlights(threadRef, [clicked.id]);
          dismiss();
        }}
        onDismiss={dismiss}
      />
    );
  };

  return (
    <>
      <HighlightNoteMarkers
        container={viewport}
        viewport={viewport}
        threadRef={threadRef}
        onOpen={openNotes}
      />
      {noteTarget && activeHighlight ? (
        <HighlightNoteSurface
          key={noteTarget.id}
          threadRef={threadRef}
          highlight={activeHighlight}
          target={noteTarget}
          noteGuard={noteGuard}
          onClose={() => setNoteTarget(null)}
          onInsert={
            onInsertNote
              ? (highlight, note) => {
                  const citation = messageHighlightCitation(threadRef, highlight, note.text);
                  return citation !== null && onInsertNote(citation);
                }
              : undefined
          }
        />
      ) : selection ? (
        renderSelection(selection)
      ) : (
        renderClickedHighlight()
      )}
    </>
  );
}

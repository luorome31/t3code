import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { msg, useMessages } from "gt-react";
import { useEffect, useState } from "react";

import ChatMarkdown from "~/components/ChatMarkdown";
import { toastManager } from "~/components/ui/toast";
import { useStableCallback } from "~/hooks/useStableCallback";
import type { MarkdownFileHighlightExcerpt } from "~/highlightStore";
import type { HighlightInsert } from "~/lib/highlightCitation";
import {
  resolveAssistantCitationRange,
  type AssistantTextSelector,
} from "~/lib/assistantTextSelection";
import type { MarkdownExtensions } from "~/markdown/wordsHast";
import { resolvePathLinkTarget } from "@t3tools/shared/fileLinks";
import { isWindowsAbsolutePath } from "@t3tools/shared/path";
import { maskMarkdownFrontmatter } from "@t3tools/shared/markdownFrontmatter";
import { MarkdownFileHighlightPainter } from "./MarkdownFileHighlightPainter";
import { MarkdownFileHighlightToolbar } from "./MarkdownFileHighlightToolbar";

export interface MarkdownFileHighlightReveal {
  readonly id: number;
  readonly selector: AssistantTextSelector;
}

const NOOP = () => undefined;

/** The folder a Markdown file's relative links and images resolve from. */
export function fileMarkdownBaseDir(cwd: string, relativePath: string): string {
  const slash = relativePath.lastIndexOf("/");
  const lastSeparator = isWindowsAbsolutePath(cwd)
    ? Math.max(slash, relativePath.lastIndexOf("\\"))
    : slash;
  return lastSeparator >= 0
    ? resolvePathLinkTarget(relativePath.slice(0, lastSeparator + 1), cwd)
    : cwd;
}

export function FileMarkdownPreview(props: {
  readonly cwd: string;
  readonly relativePath: string;
  readonly text: string;
  readonly threadRef: ScopedThreadRef;
  readonly workspaceMutationId: string | null;
  readonly revealHighlight?: MarkdownFileHighlightReveal | null;
  readonly onHighlightRevealHandled?: ((id: number) => void) | undefined;
  readonly onInsertMarkdownFileHighlights?:
    | HighlightInsert<readonly MarkdownFileHighlightExcerpt[]>
    | undefined;
  readonly className?: string;
  readonly extensions?: MarkdownExtensions | undefined;
  readonly onTaskListChange?:
    | ((input: { readonly markerOffset: number; readonly checked: boolean }) => void)
    | undefined;
  readonly onContainerChange?: ((container: HTMLDivElement | null) => void) | undefined;
}) {
  const m = useMessages();
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const handleContainerRef = useStableCallback((node: HTMLDivElement | null) => {
    setContainer(node);
    props.onContainerChange?.(node);
  });
  const viewport = container
    ? (container.closest<HTMLElement>('[data-slot="scroll-area-viewport"]') ?? container)
    : null;
  const insertHighlights = props.onInsertMarkdownFileHighlights;
  const reveal = props.revealHighlight ?? null;
  const onRevealHandled = useStableCallback(props.onHighlightRevealHandled ?? NOOP);
  const imageBaseDir = fileMarkdownBaseDir(props.cwd, props.relativePath);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the rendered Markdown DOM to a highlight requested from the Highlights panel
  useEffect(() => {
    if (container === null || reveal === null) return;
    const range = resolveAssistantCitationRange(container, reveal.selector);
    if (range === null) {
      toastManager.add({
        type: "warning",
        title: m(msg("Highlight not found")),
        description: m(
          msg("The Markdown file changed, so this highlight can no longer be located."),
        ),
      });
    } else {
      const start = range.startContainer;
      const element =
        start.nodeType === Node.ELEMENT_NODE ? (start as Element) : start.parentElement;
      element?.scrollIntoView({ block: "center" });
    }
    onRevealHandled(reveal.id);
  }, [container, m, onRevealHandled, reveal]);

  return (
    <div ref={handleContainerRef}>
      <ChatMarkdown
        text={maskMarkdownFrontmatter(props.text)}
        cwd={props.cwd}
        imageBaseDir={imageBaseDir}
        threadRef={props.threadRef}
        workspaceMutationId={props.workspaceMutationId}
        className={props.className ?? "mx-auto max-w-4xl px-6 py-5"}
        {...(props.extensions ? { extensions: props.extensions } : {})}
        onTaskListChange={props.onTaskListChange}
      />
      <MarkdownFileHighlightPainter
        container={container}
        threadRef={props.threadRef}
        workspaceRoot={props.cwd}
        relativePath={props.relativePath}
      />
      <MarkdownFileHighlightToolbar
        key={props.relativePath}
        container={container}
        viewport={viewport}
        threadRef={props.threadRef}
        workspaceRoot={props.cwd}
        relativePath={props.relativePath}
        onCite={
          insertHighlights === undefined
            ? undefined
            : (excerpt, destination) => insertHighlights([excerpt], destination)
        }
      />
    </div>
  );
}

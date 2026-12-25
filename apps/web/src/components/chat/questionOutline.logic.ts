import { isAttachmentOnlyBootstrapPrompt } from "@t3tools/shared/composerContextReferences";
import type { OrchestrationV2Question } from "@t3tools/contracts";
import type { ChatMessage } from "../../types";
import * as DateTime from "effect/DateTime";
function stripHtml(text: string): string {
  return text
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]+>/g, "");
}

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(\*|_)(.*?)\1/g, "$2")
    .replace(/~~(.*?)~~/g, "$1")
    .replace(/\\([\\`*_{}\[\]()#+\-.!>])/g, "$1");
}

/** Plain preview text of a Markdown question, without its HTML or formatting markers. */
function previewText(markdown: string): string {
  const blocks: string[] = [];
  let paragraph: string[] = [];
  let fence: string | null = null;
  const flush = () => {
    if (paragraph.length > 0) {
      blocks.push(paragraph.join("\n"));
      paragraph = [];
    }
  };
  for (const rawLine of stripHtml(markdown).replace(/\r\n?/g, "\n").split("\n")) {
    const line = rawLine.trim();
    if (fence !== null) {
      if (line.startsWith(fence)) {
        fence = null;
        flush();
      } else {
        paragraph.push(rawLine);
      }
      continue;
    }
    if (line.length === 0) {
      flush();
      continue;
    }
    const fenceMatch = /^(```+|~~~+)/.exec(line);
    if (fenceMatch !== null) {
      flush();
      fence = fenceMatch[1]!;
      continue;
    }
    if (/^([-*_])\1{2,}$/.test(line)) continue;
    const cleaned = stripInlineMarkdown(
      line
        .replace(/^#{1,6}\s+/, "")
        .replace(/^>\s?/, "")
        .replace(/^([-*+]|\d+[.)])\s+/, "")
        .replace(/^\|/, "")
        .replace(/\|$/, ""),
    ).trim();
    if (cleaned.length > 0) paragraph.push(cleaned);
  }
  flush();
  return blocks.join("\n").trim();
}

export function questionPreview(question: Pick<OrchestrationV2Question, "text" | "attachments">) {
  const text = isAttachmentOnlyBootstrapPrompt(question.text)
    ? ""
    : previewText(question.text);
  return (
    text || question.attachments.map((attachment) => attachment.name).join(", ") || "User input"
  );
}

export function isQuestionMessage(message: ChatMessage) {
  return (
    message.role === "user" &&
    (message.createdBy === undefined || message.createdBy === "user") &&
    message.scheduledTaskId === undefined &&
    message.senderThreadId === undefined
  );
}

export function questionNavigationTargets(
  questions: ReadonlyArray<OrchestrationV2Question>,
  currentMessageId: string | null,
  currentTimestamp: string | null = null,
) {
  const current = currentQuestionIndex(questions, currentMessageId, currentTimestamp);
  return {
    previous: current > 0 ? questions[current - 1] : undefined,
    next: questions[current + 1],
  };
}

export function currentQuestionIndex(
  questions: ReadonlyArray<OrchestrationV2Question>,
  messageId: string | null,
  timestamp: string | null,
) {
  const current = questions.findIndex((question) => question.messageId === messageId);
  if (current >= 0 || timestamp === null) return current;
  const anchor = new Date(timestamp).getTime();
  return questions.findLastIndex(
    (question) => DateTime.toEpochMillis(question.createdAt) <= anchor,
  );
}

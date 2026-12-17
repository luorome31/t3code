import type {
  OrchestrationV2RuntimeRequest,
  OrchestrationV2ThreadProjection,
  OrchestrationV2TurnItem,
  ProviderApprovalDecision,
  ProviderUserInputAnswers,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

type ApprovalRequestItem = Extract<OrchestrationV2TurnItem, { readonly type: "approval_request" }>;
type UserInputRequestItem = Extract<
  OrchestrationV2TurnItem,
  { readonly type: "user_input_request" }
>;

export interface PendingItemRuntimeRequest {
  readonly request: OrchestrationV2RuntimeRequest;
  readonly approvalItem?: ApprovalRequestItem;
  readonly userInputItem?: UserInputRequestItem;
}

export type ItemRuntimeReply =
  | {
      readonly kind: "approval";
      readonly decision: ProviderApprovalDecision;
      readonly feedback?: string;
    }
  | {
      readonly kind: "user_input";
      readonly answers: ProviderUserInputAnswers;
    };

const normalize = (value: string) => value.trim().toLowerCase();

const APPROVAL_KINDS = new Set([
  "command",
  "file-read",
  "file-change",
  "mcp-elicitation",
  "permission",
]);

const requestMillis = (request: OrchestrationV2RuntimeRequest) => {
  try {
    return DateTime.toEpochMillis(request.createdAt);
  } catch {
    return 0;
  }
};

/** Lists pending requests on a thread that a bot item reply can answer, oldest first. */
export function answerablePendingRuntimeRequests(
  projection: Pick<OrchestrationV2ThreadProjection, "runtimeRequests" | "turnItems">,
): ReadonlyArray<PendingItemRuntimeRequest> {
  const pending = projection.runtimeRequests
    .filter((request) => request.status === "pending")
    .toSorted(
      (left, right) =>
        requestMillis(left) - requestMillis(right) || left.id.localeCompare(right.id),
    );
  const answerable: Array<PendingItemRuntimeRequest> = [];
  for (const request of pending) {
    if (request.kind === "user_input") {
      const userInputItem = projection.turnItems.findLast(
        (item) => item.type === "user_input_request" && item.requestId === request.id,
      );
      if (userInputItem?.type === "user_input_request" && userInputItem.questions.length > 0) {
        answerable.push({ request, userInputItem });
      }
      continue;
    }
    if (!APPROVAL_KINDS.has(request.kind)) continue;
    const approvalItem = projection.turnItems.findLast(
      (item) => item.type === "approval_request" && item.requestId === request.id,
    );
    answerable.push({
      request,
      ...(approvalItem?.type === "approval_request" ? { approvalItem } : {}),
    });
  }
  return answerable;
}

/** Picks the oldest pending request on a thread that a bot item reply can answer. */
export function answerablePendingRuntimeRequest(
  projection: Pick<OrchestrationV2ThreadProjection, "runtimeRequests" | "turnItems">,
): PendingItemRuntimeRequest | null {
  return answerablePendingRuntimeRequests(projection)[0] ?? null;
}

/** Picks the oldest answerable request not already associated with another item. */
export function unownedAnswerablePendingRuntimeRequest(
  projection: Pick<OrchestrationV2ThreadProjection, "runtimeRequests" | "turnItems">,
  claimedRequestIds: ReadonlySet<string>,
): PendingItemRuntimeRequest | null {
  return (
    answerablePendingRuntimeRequests(projection).find(
      (pending) => !claimedRequestIds.has(pending.request.id),
    ) ?? null
  );
}

function optionValue(option: { readonly label: string; readonly value?: string | undefined }) {
  return option.value ?? option.label;
}

function matchQuestionOptions(
  question: UserInputRequestItem["questions"][number],
  text: string,
): ReadonlyArray<string> {
  const normalized = normalize(text);
  if (normalized.length === 0) return [];
  const exact = question.options.filter((option) => {
    const label = normalize(option.label);
    const value = normalize(optionValue(option));
    return normalized === label || normalized === value;
  });
  if (exact.length > 0) {
    return Array.from(new Set(exact.map(optionValue)));
  }
  const included = question.options.filter((option) => {
    const label = normalize(option.label);
    const value = normalize(optionValue(option));
    return (
      (label.length > 0 && normalized.includes(label)) ||
      (value.length > 0 && normalized.includes(value))
    );
  });
  if (question.multiSelect === true) {
    return Array.from(new Set(included.map(optionValue)));
  }
  const longest = included.toSorted(
    (left, right) => normalize(optionValue(right)).length - normalize(optionValue(left)).length,
  )[0];
  return longest === undefined ? [] : [optionValue(longest)];
}

function userInputAnswerForQuestion(
  question: UserInputRequestItem["questions"][number],
  text: string,
): string | ReadonlyArray<string> | null {
  const matched = matchQuestionOptions(question, text);
  if (matched.length > 0) {
    return question.multiSelect === true ? matched : matched[0]!;
  }
  if (question.allowCustomAnswer !== false) {
    return text.trim();
  }
  if (question.required === false && question.options.length === 0) {
    return "";
  }
  return null;
}

function mapUserInputReply(
  item: UserInputRequestItem,
  text: string,
): ProviderUserInputAnswers | null {
  const entries: Array<readonly [string, string | ReadonlyArray<string>]> = [];
  for (const question of item.questions) {
    const answer = userInputAnswerForQuestion(question, text);
    if (answer === null) return null;
    entries.push([question.id, answer]);
  }
  return Object.fromEntries(entries);
}

const CANCEL_REPLY = /\b(cancel|abort|stop)\b/i;
const DECLINE_REPLY =
  /\b(?:decline|reject|deny|block|unapproved|disallowed|denied)\b|^\s*(?:no|nope|nah|not|never|don'?t|dont|do not)\b|\b(?:don'?t|do not|never)\s+(?:allow|approve|accept|run|continue|proceed|confirm|do (?:it|that))\b|\b(?:not|never)\s+(?:approved?|allowed?|accepted?|ok(?:ay)?|confirmed?)\b/i;
const APPROVE_REPLY =
  /\b(?:approve[ds]?|accept(?:ed)?|allow(?:ed)?|yes|yeah|yep|ok|okay|proceed|continue|confirm(?:ed)?|go ahead|looks good|lgtm)\b/i;
const ALWAYS_REPLY = /\b(?:always|permanent(?:ly)?|never ask|don'?t ask)\b/i;
const SESSION_REPLY = /\b(?:session|for this session|this session)\b/i;
const CONDITIONAL_REPLY =
  /\b(?:but|however|unless|except|only if|ask first|not until|until|before|wait)\b/i;
const QUESTION_REPLY = (text: string) =>
  /\?\s*$/.test(text) ||
  /^(?:can|could|would|will|should|may)\s+(?:you|we|i|it|this|that|they|he|she)\b/i.test(text) ||
  /^(?:is|are|does|did|has|have)\s+(?:it|this|that|there|we|you|i|they|he|she)\b/i.test(text) ||
  /^do\s+(?:you|we|they)\b/i.test(text);

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const includesPhrase = (text: string, phrase: string) =>
  new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRegex(phrase)}(?=$|[^\\p{L}\\p{N}])`, "iu").test(text);

function mapApprovalReply(
  pending: PendingItemRuntimeRequest,
  text: string,
): { readonly decision: ProviderApprovalDecision; readonly feedback?: string } | null {
  const normalized = normalize(text);
  if (normalized.length === 0) return null;
  const options = pending.approvalItem?.options ?? [];
  const exact = options.find(
    (option) => normalize(option.label) === normalized || normalize(option.decision) === normalized,
  );
  if (exact !== undefined) return { decision: exact.decision };

  for (const decision of [
    "acceptForSession",
    "acceptAlways",
    "accept",
    "decline",
    "cancel",
  ] as const) {
    if (normalized === decision.toLowerCase()) {
      return { decision };
    }
  }
  if (QUESTION_REPLY(text)) return null;
  if (CANCEL_REPLY.test(text)) return { decision: "cancel" };
  if (DECLINE_REPLY.test(text)) return { decision: "decline" };
  if (CONDITIONAL_REPLY.test(text)) return null;
  if (APPROVE_REPLY.test(text)) {
    if (ALWAYS_REPLY.test(text)) return { decision: "acceptAlways" };
    if (SESSION_REPLY.test(text)) return { decision: "acceptForSession" };
    const included = options
      .filter((option) => {
        const label = normalize(option.label);
        return label.length > 0 && includesPhrase(normalized, label);
      })
      .toSorted((left, right) => normalize(right.label).length - normalize(left.label).length)[0];
    if (included !== undefined) return { decision: included.decision };
    return { decision: "accept" };
  }
  const included = options
    .filter((option) => {
      const label = normalize(option.label);
      return label.length > 0 && includesPhrase(normalized, label);
    })
    .toSorted((left, right) => normalize(right.label).length - normalize(left.label).length)[0];
  if (included !== undefined && !DECLINE_REPLY.test(text) && !CANCEL_REPLY.test(text)) {
    return { decision: included.decision };
  }
  const supportsFeedback =
    pending.request.responseCapability.type === "live" &&
    pending.request.responseCapability.supportsFeedback === true;
  if (supportsFeedback) return { decision: "decline", feedback: text.trim() };
  return null;
}

/** Maps a suggested reply onto a provider approval decision or user-input answers. */
export function mapItemReplyToRuntimeResponse(
  pending: PendingItemRuntimeRequest,
  text: string,
): ItemRuntimeReply | null {
  if (pending.request.kind === "user_input") {
    if (pending.userInputItem === undefined) return null;
    const answers = mapUserInputReply(pending.userInputItem, text);
    return answers === null ? null : { kind: "user_input", answers };
  }
  const approval = mapApprovalReply(pending, text);
  return approval === null ? null : { kind: "approval", ...approval };
}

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

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const includesPhrase = (text: string, phrase: string) =>
  new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRegex(phrase)}(?=$|[^\\p{L}\\p{N}])`, "iu").test(text);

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
      (label.length > 0 && includesPhrase(text, label)) ||
      (value.length > 0 && includesPhrase(text, value))
    );
  });
  if (question.multiSelect === true) {
    return Array.from(new Set(included.map(optionValue)));
  }
  const matched = Array.from(new Set(included.map(optionValue)));
  return matched.length === 1 ? matched : [];
}

function userInputAnswerForQuestion(
  question: UserInputRequestItem["questions"][number],
  text: string,
): string | ReadonlyArray<string> | null {
  const matched = matchQuestionOptions(question, text);
  if (matched.length > 0) {
    return question.multiSelect === true ? matched : matched[0]!;
  }
  const normalized = normalize(text);
  if (question.options.length > 0) {
    const ambiguous = question.options.filter((option) => {
      const label = normalize(option.label);
      const value = normalize(optionValue(option));
      return (
        (label.length > 0 && includesPhrase(text, label)) ||
        (value.length > 0 && includesPhrase(text, value))
      );
    });
    if (question.multiSelect !== true && new Set(ambiguous.map(optionValue)).size > 1) {
      return null;
    }
  }
  if (question.allowCustomAnswer !== false) {
    return normalized.length === 0 ? null : text.trim();
  }
  if (question.required === false && question.options.length === 0) {
    return "";
  }
  return null;
}

function structuredAnswerValue(
  question: UserInputRequestItem["questions"][number],
  value: unknown,
): string | ReadonlyArray<string> | null {
  const values = Array.isArray(value) ? value : [value];
  if (values.some((entry) => typeof entry !== "string")) return null;
  if (Array.isArray(value) && question.multiSelect !== true) return null;
  const normalized = values.map((entry) => normalize(entry as string));
  if (normalized.some((entry) => entry.length === 0)) return null;
  const options = question.options;
  if (options.length === 0) {
    return Array.isArray(value) ? (values as string[]) : (values[0] as string);
  }
  const resolved: Array<string> = [];
  for (const entry of normalized) {
    const option = options.find(
      (candidate) =>
        normalize(candidate.label) === entry || normalize(optionValue(candidate)) === entry,
    );
    if (option !== undefined) {
      resolved.push(optionValue(option));
      continue;
    }
    if (question.allowCustomAnswer === false) return null;
    const original = (Array.isArray(value) ? value : [value]).find(
      (candidate) => normalize(candidate as string) === entry,
    ) as string;
    resolved.push(original.trim());
  }
  return Array.isArray(value) ? resolved : resolved[0]!;
}

function structuredUserInputAnswers(
  item: UserInputRequestItem,
  text: string,
): ProviderUserInputAnswers | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{")) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  if (Object.keys(record).length !== item.questions.length) return null;
  const entries: Array<readonly [string, string | ReadonlyArray<string>]> = [];
  for (const question of item.questions) {
    if (!Object.hasOwn(record, question.id)) return null;
    const answer = structuredAnswerValue(question, record[question.id]);
    if (answer === null) return null;
    entries.push([question.id, answer]);
  }
  return Object.fromEntries(entries);
}

function mapUserInputReply(
  item: UserInputRequestItem,
  text: string,
): ProviderUserInputAnswers | null {
  if (item.questions.length > 1) {
    const structured = structuredUserInputAnswers(item, text);
    if (structured !== null) return structured;
    const lines = text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    if (lines.length !== item.questions.length) return null;
    const entries: Array<readonly [string, string | ReadonlyArray<string>]> = [];
    for (const [index, question] of item.questions.entries()) {
      const answer = userInputAnswerForQuestion(question, lines[index]!);
      if (answer === null) return null;
      entries.push([question.id, answer]);
    }
    return Object.fromEntries(entries);
  }
  const entries: Array<readonly [string, string | ReadonlyArray<string>]> = [];
  for (const question of item.questions) {
    const answer = userInputAnswerForQuestion(question, text);
    if (answer === null) return null;
    entries.push([question.id, answer]);
  }
  return Object.fromEntries(entries);
}

const stripTrailingPunctuation = (value: string) => value.replace(/[\s.!]+$/g, "").trim();
const stripPoliteAffixes = (value: string) => {
  let current = stripTrailingPunctuation(value).replace(/^[\s,]+|[\s,]+$/g, "");
  for (let index = 0; index < 4; index += 1) {
    const next = current
      .replace(/^(?:please|pls|yes|yeah|yep|yup|ok|okay|sure)\b[\s,]*/i, "")
      .replace(/[\s,]+(?:please|pls|thanks|thank you)$/i, "")
      .replace(/^[\s,]+|[\s,]+$/g, "");
    if (next === current) break;
    current = next;
  }
  return current;
};

const APPROVAL_ALWAYS_REPLY =
  /^(?:(?:always|permanently)(?:\s+(?:allow|approve|accept|yes))?|(?:allow|approve|accept)\s+(?:always|permanently)|never ask(?:\s+again)?|don'?t ask(?:\s+again)?|(?:always|permanently)[\s,]+(?:yes|allow|approve|accept))$/i;
const APPROVAL_SESSION_REPLY =
  /^(?:(?:allow|approve|accept)(?:\s+(?:it|this|that))?[\s,]+(?:for\s+)?(?:this\s+)?session|(?:for\s+)?(?:this\s+)?session)$/i;
const APPROVAL_CONDITIONAL_REPLY =
  /\b(?:if|unless|except|but|however|though|although|maybe|perhaps|unsure|not sure|not always|i think|i guess|probably|possibly|provided|assuming|as long as|until|before|wait|hold on|later|depends|depending)\b/i;
const APPROVAL_NEGATIVE_REPLY =
  /\b(?:decline|reject|deny|denied|block|refuse|veto|unapproved|disallowed|do not|don'?t|never|cannot|can'?t|won'?t|will not|not|no|nope|nah)\b/i;
const APPROVAL_POSITIVE_REPLY =
  /^(?:yes|yeah|yep|yup|ok|okay|sure|approve|approved|accept|accepted|allow|allowed|proceed|continue|confirm|confirmed|go ahead|lgtm|looks good|do it|ship it|go for it|yes please)$/i;
const QUESTION_REPLY = (text: string) =>
  text.includes("?") ||
  /^(?:can|could|would|will|should|may)\s+(?:you|we|i|it|this|that|they|he|she)\b/i.test(text) ||
  /^(?:is|are|does|did|has|have)\s+(?:it|this|that|there|we|you|i|they|he|she)\b/i.test(text) ||
  /^do\s+(?:you|we|they)\b/i.test(text);

function mapApprovalReply(
  pending: PendingItemRuntimeRequest,
  text: string,
): { readonly decision: ProviderApprovalDecision; readonly feedback?: string } | null {
  const normalized = normalize(text);
  if (normalized.length === 0) return null;
  const options = pending.approvalItem?.options ?? [];
  const cleaned = stripTrailingPunctuation(normalized);
  const bare = stripPoliteAffixes(normalized);
  const exact = options.find((option) => {
    const label = stripTrailingPunctuation(normalize(option.label));
    const value = stripTrailingPunctuation(normalize(optionValue(option)));
    const decision = normalize(option.decision);
    return (
      cleaned === label ||
      cleaned === value ||
      cleaned === decision ||
      bare === label ||
      bare === value ||
      bare === decision
    );
  });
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
  if (APPROVAL_ALWAYS_REPLY.test(bare)) return { decision: "acceptAlways" };
  if (APPROVAL_SESSION_REPLY.test(bare)) return { decision: "acceptForSession" };
  if (QUESTION_REPLY(text)) return null;
  if (APPROVAL_CONDITIONAL_REPLY.test(text)) return null;
  if (/^(?:cancel|abort|stop)(?:\s+(?:it|this|that|run|the run|everything))?$/i.test(bare)) {
    return { decision: "cancel" };
  }
  if (APPROVAL_NEGATIVE_REPLY.test(text)) return { decision: "decline" };
  if (APPROVAL_POSITIVE_REPLY.test(bare)) return { decision: "accept" };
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

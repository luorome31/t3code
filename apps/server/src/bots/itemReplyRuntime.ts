import {
  BOT_ITEM_BODY_MAX_CHARS,
  BOT_ITEM_SUGGESTED_REPLIES_MAX,
  BOT_ITEM_SUGGESTED_REPLY_MAX_CHARS,
  BOT_ITEM_TITLE_MAX_CHARS,
  BOT_ITEM_WAITING_REASON_MAX_CHARS,
  RunId,
  type BotItemRequestKind,
  type OrchestrationV2RuntimeRequest,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2TurnItem,
  type OrchestrationV2UserInputQuestion,
  type ProviderApprovalDecision,
  type ProviderApprovalOption,
  type ProviderUserInputAnswers,
  type RuntimeRequestId,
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

export interface ItemRuntimeReplyInput {
  readonly text?: string | undefined;
  readonly decision?: ProviderApprovalDecision | undefined;
  readonly answers?: ProviderUserInputAnswers | undefined;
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

export type ExplicitRuntimeRequestLookup =
  | { readonly status: "missing" }
  | { readonly status: "resolved" }
  | { readonly status: "stale" }
  | { readonly status: "cancelled" }
  | {
      readonly status: "pending";
      readonly pending: PendingItemRuntimeRequest | null;
    };

export interface PendingRuntimeRequestMetadata {
  readonly requestKind: BotItemRequestKind;
  readonly title: string;
  readonly waitingReason: string;
  readonly requestPrompt?: string;
  readonly suggestedReplies: ReadonlyArray<string>;
  readonly approvalOptions?: ReadonlyArray<ProviderApprovalOption>;
  readonly approvalSupportsFeedback?: boolean;
  readonly userInputQuestions?: ReadonlyArray<OrchestrationV2UserInputQuestion>;
}

const normalize = (value: string) => value.trim().toLowerCase();

const APPROVAL_KINDS = new Set([
  "command",
  "file-read",
  "file-change",
  "mcp-elicitation",
  "permission",
]);

const DEFAULT_APPROVAL_OPTIONS: ReadonlyArray<ProviderApprovalOption> = [
  { decision: "accept", label: "Allow" },
  { decision: "decline", label: "Deny" },
];

const requestMillis = (request: OrchestrationV2RuntimeRequest) => {
  try {
    return DateTime.toEpochMillis(request.createdAt);
  } catch {
    return 0;
  }
};

function isResumablePendingRuntimeRequest(
  request: Pick<OrchestrationV2RuntimeRequest, "status" | "responseCapability">,
): boolean {
  return request.status === "pending" && request.responseCapability?.type !== "not_resumable";
}

function toPendingItemRuntimeRequest(
  request: OrchestrationV2RuntimeRequest,
  turnItems: ReadonlyArray<OrchestrationV2TurnItem>,
): PendingItemRuntimeRequest | null {
  if (!isResumablePendingRuntimeRequest(request)) return null;
  if (request.kind === "user_input") {
    const userInputItem = turnItems.findLast(
      (item) => item.type === "user_input_request" && item.requestId === request.id,
    );
    if (userInputItem?.type === "user_input_request" && userInputItem.questions.length > 0) {
      return { request, userInputItem };
    }
    return null;
  }
  if (!APPROVAL_KINDS.has(request.kind)) return null;
  const approvalItem = turnItems.findLast(
    (item) => item.type === "approval_request" && item.requestId === request.id,
  );
  return {
    request,
    ...(approvalItem?.type === "approval_request" ? { approvalItem } : {}),
  };
}

/** Lists pending resumable requests on a thread that a bot item reply can answer, oldest first. */
export function answerablePendingRuntimeRequests(
  projection: Pick<OrchestrationV2ThreadProjection, "runtimeRequests" | "turnItems">,
): ReadonlyArray<PendingItemRuntimeRequest> {
  const pending = projection.runtimeRequests
    .filter((request) => isResumablePendingRuntimeRequest(request))
    .toSorted(
      (left, right) =>
        requestMillis(left) - requestMillis(right) || left.id.localeCompare(right.id),
    );
  const answerable: Array<PendingItemRuntimeRequest> = [];
  for (const request of pending) {
    const entry = toPendingItemRuntimeRequest(request, projection.turnItems);
    if (entry !== null) answerable.push(entry);
  }
  return answerable;
}

const RUN_NODE_PREFIX = "node:run:";

/** Resolves the orchestration RunId that raised a runtime request, when known. */
function runtimeRequestRunId(
  projection: Pick<OrchestrationV2ThreadProjection, "turnItems">,
  request: Pick<OrchestrationV2RuntimeRequest, "id" | "nodeId">,
): RunId | null {
  for (let index = projection.turnItems.length - 1; index >= 0; index -= 1) {
    const item = projection.turnItems[index];
    if (
      item !== undefined &&
      (item.type === "approval_request" || item.type === "user_input_request") &&
      item.requestId === request.id &&
      item.runId != null
    ) {
      return item.runId;
    }
  }
  const nodeId = String(request.nodeId);
  if (nodeId.startsWith(RUN_NODE_PREFIX)) {
    const rest = nodeId.slice(RUN_NODE_PREFIX.length);
    const separator = rest.indexOf(":");
    const encoded = separator === -1 ? rest : rest.slice(0, separator);
    if (encoded.length > 0) {
      try {
        return RunId.make(decodeURIComponent(encoded));
      } catch {
        return RunId.make(encoded);
      }
    }
  }
  return null;
}

/** Picks the oldest answerable request not already associated with another item. */
export function unownedAnswerablePendingRuntimeRequest(
  projection: Pick<OrchestrationV2ThreadProjection, "runtimeRequests" | "turnItems">,
  claimedRequestIds: ReadonlySet<string>,
  expectedRunId?: RunId | null,
): PendingItemRuntimeRequest | null {
  return (
    answerablePendingRuntimeRequests(projection).find((pending) => {
      if (claimedRequestIds.has(pending.request.id)) return false;
      if (expectedRunId != null) {
        const requestRunId = runtimeRequestRunId(projection, pending.request);
        if (requestRunId !== null && requestRunId !== expectedRunId) return false;
      }
      return true;
    }) ?? null
  );
}

/** Looks up one explicitly associated runtime request without falling back to unrelated requests. */
export function findExplicitPendingRuntimeRequest(
  projection: Pick<OrchestrationV2ThreadProjection, "runtimeRequests" | "turnItems">,
  requestId: RuntimeRequestId,
): ExplicitRuntimeRequestLookup {
  const request = projection.runtimeRequests.find((candidate) => candidate.id === requestId);
  if (request === undefined) return { status: "missing" };
  if (request.status === "resolved") return { status: "resolved" };
  if (request.status === "cancelled") return { status: "cancelled" };
  if (request.status === "expired" || request.responseCapability?.type === "not_resumable") {
    return { status: "stale" };
  }
  return {
    status: "pending",
    pending: toPendingItemRuntimeRequest(request, projection.turnItems),
  };
}

function capChars(value: string, max: number): string {
  return Array.from(value).slice(0, max).join("").trim();
}

function singleLine(value: string, max: number): string {
  const first =
    value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? value.trim();
  return capChars(first.replace(/\s+/g, " "), max);
}

function capSuggestedReplies(labels: ReadonlyArray<string>): ReadonlyArray<string> {
  const unique: Array<string> = [];
  const seen = new Set<string>();
  for (const label of labels) {
    const trimmed = capChars(label.trim(), BOT_ITEM_SUGGESTED_REPLY_MAX_CHARS);
    if (trimmed.length === 0) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(trimmed);
    if (unique.length >= BOT_ITEM_SUGGESTED_REPLIES_MAX) break;
  }
  return unique;
}

/** Extracts native item title, waiting reason, options, and questions from a pending runtime request. */
export function extractPendingRuntimeRequestMetadata(
  pending: PendingItemRuntimeRequest,
): PendingRuntimeRequestMetadata {
  if (pending.request.kind === "user_input" && pending.userInputItem !== undefined) {
    const questions = pending.userInputItem.questions;
    const first = questions[0];
    const promptLines = questions.map((q) => q.question.trim()).filter((line) => line.length > 0);
    const requestPrompt =
      promptLines.length > 0
        ? capChars(promptLines.join("\n"), BOT_ITEM_BODY_MAX_CHARS)
        : undefined;
    const titleSource = first?.header?.trim() || first?.question?.trim() || "Input required";
    const reasonSource = first?.question?.trim() || titleSource;
    const suggestedReplies =
      questions.length === 1 && first !== undefined
        ? capSuggestedReplies(first.options.map((option) => option.label))
        : [];
    return {
      requestKind: "user_input",
      title: singleLine(titleSource, BOT_ITEM_TITLE_MAX_CHARS) || "Input required",
      waitingReason: capChars(reasonSource, BOT_ITEM_WAITING_REASON_MAX_CHARS) || "Input required.",
      ...(requestPrompt === undefined ? {} : { requestPrompt }),
      suggestedReplies,
      userInputQuestions: questions,
    };
  }
  const approvalItem = pending.approvalItem;
  const approvalOptions =
    approvalItem?.options !== undefined && approvalItem.options.length > 0
      ? approvalItem.options
      : DEFAULT_APPROVAL_OPTIONS;
  const promptText = approvalItem?.prompt?.trim();
  const reasonText = approvalItem?.reason?.trim();
  const requestPrompt =
    promptText && promptText.length > 0
      ? capChars(promptText, BOT_ITEM_BODY_MAX_CHARS)
      : reasonText && reasonText.length > 0
        ? capChars(reasonText, BOT_ITEM_BODY_MAX_CHARS)
        : undefined;
  const titleSource = promptText || reasonText || `Approve ${pending.request.kind}`;
  const reasonSource = reasonText || promptText || "Approval required.";
  const approvalSupportsFeedback =
    pending.request.responseCapability?.type === "live" &&
    pending.request.responseCapability.supportsFeedback === true;
  return {
    requestKind: "approval",
    title: singleLine(titleSource, BOT_ITEM_TITLE_MAX_CHARS) || "Approval required",
    waitingReason:
      capChars(reasonSource, BOT_ITEM_WAITING_REASON_MAX_CHARS) || "Approval required.",
    ...(requestPrompt === undefined ? {} : { requestPrompt }),
    suggestedReplies: capSuggestedReplies(approvalOptions.map((option) => option.label)),
    approvalOptions,
    approvalSupportsFeedback,
  };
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
  if (normalized.some((entry) => entry.length === 0)) {
    if (!Array.isArray(value) && question.required === false && question.options.length === 0) {
      return "";
    }
    return null;
  }
  const options = question.options;
  if (options.length === 0) {
    return Array.isArray(value) ? (values as string[]) : (values[0] as string).trim();
  }
  const resolved: Array<string> = [];
  for (const [index, entry] of normalized.entries()) {
    const option = options.find(
      (candidate) =>
        normalize(candidate.label) === entry || normalize(optionValue(candidate)) === entry,
    );
    if (option !== undefined) {
      resolved.push(optionValue(option));
      continue;
    }
    if (question.allowCustomAnswer === false) return null;
    resolved.push((values[index] as string).trim());
  }
  return Array.isArray(value) ? resolved : resolved[0]!;
}

function validateStructuredAnswersRecord(
  item: UserInputRequestItem,
  record: Record<string, unknown>,
): ProviderUserInputAnswers | null {
  const questionIds = new Set(item.questions.map((q) => q.id));
  for (const key of Object.keys(record)) {
    if (!questionIds.has(key)) return null;
  }
  const entries: Array<readonly [string, string | ReadonlyArray<string>]> = [];
  for (const question of item.questions) {
    if (!Object.hasOwn(record, question.id)) {
      if (question.required === false) continue;
      return null;
    }
    const answer = structuredAnswerValue(question, record[question.id]);
    if (answer === null) return null;
    entries.push([question.id, answer]);
  }
  if (entries.length === 0 && item.questions.length > 0) return null;
  return Object.fromEntries(entries);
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
  return validateStructuredAnswersRecord(item, parsed as Record<string, unknown>);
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

const stripTrailingPunctuation = (value: string) => value.replace(/[\s.!。！，,、]+$/gu, "").trim();

const stripPoliteAffixes = (value: string) => {
  let current = stripTrailingPunctuation(value).replace(/^[\s,，、]+|[\s,，、]+$/gu, "");
  for (let index = 0; index < 4; index += 1) {
    const withoutPrefix = current
      .replace(/^(?:please|pls|请)\s*/iu, "")
      .replace(/^[\s,，、]+|[\s,，、]+$/gu, "");
    const withoutAffirmPrefix =
      withoutPrefix !== current
        ? withoutPrefix
        : (() => {
            const candidate = current
              .replace(/^(?:yes|yeah|yep|yup|ok|okay|sure)\b[\s,]+/iu, "")
              .replace(/^[\s,]+|[\s,]+$/gu, "");
            // Never strip a standalone affirmation like "Yes" or "OK" into an empty string.
            return candidate.length > 0 ? candidate : current;
          })();
    const next = withoutAffirmPrefix
      .replace(/[\s,]+(?:please|pls|thanks|thank you)$/iu, "")
      .replace(/[\s,，、]*(?:谢谢|感谢)$/u, "")
      .replace(/^[\s,，、]+|[\s,，、]+$/gu, "");
    if (next === current || next.length === 0) break;
    current = next;
  }
  return current;
};

const APPROVAL_ALWAYS_REPLY =
  /^(?:(?:always|permanently)(?:\s+(?:allow|approve|accept|yes))?|(?:allow|approve|accept)\s+(?:always|permanently)|never ask(?:\s+again)?|don'?t ask(?:\s+again)?|(?:always|permanently)[\s,]+(?:yes|allow|approve|accept)|总是允许|始终允许|永久允许|一直允许|总是同意|永久同意|不再询问)$/iu;
const APPROVAL_SESSION_REPLY =
  /^(?:(?:allow|approve|accept)(?:\s+(?:it|this|that))?[\s,]+(?:for\s+)?(?:this\s+)?session|(?:for\s+)?(?:this\s+)?session|本次会话允许|当前会话允许|本会话允许|这次会话允许|本次会话同意)$/iu;
const APPROVAL_CANCEL_REPLY =
  /^(?:cancel|abort|stop)(?:\s+(?:it|this|that|run|the run|everything))?$|^(?:取消|中止|停止|算了)$/iu;
const APPROVAL_CONDITIONAL_REPLY =
  /\b(?:if|unless|except|but|however|though|although|maybe|perhaps|unsure|not sure|not always|i think|i guess|probably|possibly|provided|assuming|as long as|until|before|wait|hold on|later|depends|depending)\b|(?:如果|要是|假如|除非|但是|不过|虽然|可能|也许|不确定|不一定|先看看|先别急|等等|再说|看情况|取决于)/iu;
const APPROVAL_NEGATIVE_REPLY =
  /^(?:no|nope|nah|decline|declined|reject|rejected|deny|denied|block|blocked|refuse|refused|veto|not approved|unapproved|disallowed|do not(?:\s+[\p{L}\p{N}'-]+){1,4}|don'?t(?:\s+[\p{L}\p{N}'-]+){1,4}|i\s+(?:cannot|can'?t|won'?t|will not|do not|don'?t)\s+(?:approve|allow|accept|run|proceed|ship)(?:\s+(?:it|this|that))?|(?:please\s+)?(?:do not|don'?t)\s+(?:approve|allow|accept|run|proceed|ship)(?:\s+(?:it|this|that))?)$|^(?:拒绝|不同意|不允许|不批准|不通过|不行|不可以|不要|否|驳回|禁止|别运行|不要运行|别执行|不要执行)$/iu;
const APPROVAL_POSITIVE_REPLY =
  /^(?:yes|yeah|yep|yup|ok|okay|sure|approve|approved|accept|accepted|allow|allowed|proceed|continue|confirm|confirmed|go ahead|lgtm|looks good|do it|ship it|go for it|yes please|同意|允许|批准|通过|确认|接受|准许|好|好的|可以|行|继续|没问题|同意执行|允许执行)$/iu;
const QUESTION_REPLY = (text: string) =>
  text.includes("?") ||
  text.includes("？") ||
  /[吗呢么][\s。！!？?]*$/u.test(text.trim()) ||
  /^(?:是不是|能不能|可以吗|行不行|为什么|怎么)/u.test(text.trim()) ||
  /^(?:can|could|would|will|should|may)\s+(?:you|we|i|it|this|that|they|he|she)\b/i.test(text) ||
  /^(?:is|are|does|did|has|have)\s+(?:it|this|that|there|we|you|i|they|he|she)\b/i.test(text) ||
  /^do\s+(?:you|we|they)\b/i.test(text);

function mapApprovalReply(
  pending: PendingItemRuntimeRequest,
  text: string,
): { readonly decision: ProviderApprovalDecision; readonly feedback?: string } | null {
  const normalized = normalize(text);
  if (normalized.length === 0) return null;
  if (QUESTION_REPLY(text)) return null;
  if (APPROVAL_CONDITIONAL_REPLY.test(text)) return null;

  const cleaned = stripTrailingPunctuation(normalized);
  const bare = stripPoliteAffixes(normalized);

  if (APPROVAL_NEGATIVE_REPLY.test(cleaned) || APPROVAL_NEGATIVE_REPLY.test(bare)) {
    return { decision: "decline" };
  }

  const options = pending.approvalItem?.options ?? [];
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
    if (cleaned === decision.toLowerCase() || bare === decision.toLowerCase()) {
      return { decision };
    }
  }
  if (APPROVAL_ALWAYS_REPLY.test(cleaned) || APPROVAL_ALWAYS_REPLY.test(bare)) {
    return { decision: "acceptAlways" };
  }
  if (APPROVAL_SESSION_REPLY.test(cleaned) || APPROVAL_SESSION_REPLY.test(bare)) {
    return { decision: "acceptForSession" };
  }
  if (APPROVAL_CANCEL_REPLY.test(cleaned) || APPROVAL_CANCEL_REPLY.test(bare)) {
    return { decision: "cancel" };
  }
  if (APPROVAL_POSITIVE_REPLY.test(cleaned) || APPROVAL_POSITIVE_REPLY.test(bare)) {
    return { decision: "accept" };
  }
  // Never auto-approve or auto-decline unknown or ambiguous text.
  return null;
}

/**
 * Maps a native structured reply (`decision` / `answers`) or unambiguous text reply onto
 * a provider approval decision or user-input answers. Unknown or ambiguous text returns null.
 */
export function mapItemReplyToRuntimeResponse(
  pending: PendingItemRuntimeRequest,
  input: string | ItemRuntimeReplyInput,
): ItemRuntimeReply | null {
  if (!isResumablePendingRuntimeRequest(pending.request)) return null;
  const normalizedInput: ItemRuntimeReplyInput =
    typeof input === "string" ? { text: input } : input;

  if (pending.request.kind === "user_input") {
    if (pending.userInputItem === undefined) return null;
    if (normalizedInput.decision !== undefined) return null;
    if (normalizedInput.answers !== undefined) {
      const answers = validateStructuredAnswersRecord(
        pending.userInputItem,
        normalizedInput.answers,
      );
      return answers === null ? null : { kind: "user_input", answers };
    }
    if (normalizedInput.text === undefined) return null;
    const answers = mapUserInputReply(pending.userInputItem, normalizedInput.text);
    return answers === null ? null : { kind: "user_input", answers };
  }

  if (normalizedInput.answers !== undefined) return null;
  if (normalizedInput.decision !== undefined) {
    const supportsFeedback =
      pending.request.responseCapability?.type === "live" &&
      pending.request.responseCapability.supportsFeedback === true;
    const feedback =
      normalizedInput.decision === "decline" &&
      supportsFeedback &&
      normalizedInput.text !== undefined &&
      normalizedInput.text.trim().length > 0
        ? normalizedInput.text.trim()
        : undefined;
    return {
      kind: "approval",
      decision: normalizedInput.decision,
      ...(feedback === undefined ? {} : { feedback }),
    };
  }
  if (normalizedInput.text === undefined) return null;
  const approval = mapApprovalReply(pending, normalizedInput.text);
  return approval === null ? null : { kind: "approval", ...approval };
}

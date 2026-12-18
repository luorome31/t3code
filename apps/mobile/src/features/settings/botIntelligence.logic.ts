import {
  BOT_MEMORY_MAX_CHARS,
  BOT_SKILL_FILE_MAX_BYTES,
  BOT_SKILL_FILE_MAX_CHARS,
  BOT_SKILL_NAME_MAX_CHARS,
  BOT_SUGGESTION_ACTION_MAX_CHARS,
  BOT_SUGGESTION_EVIDENCE_MAX,
  BOT_SUGGESTION_SUMMARY_MAX_CHARS,
  BOT_SUGGESTION_TITLE_MAX_CHARS,
  type BotId,
  type BotLookAroundCadence,
  type BotLookAroundConfig,
  type BotLookAroundSetInput,
  type BotSuggestion,
  type BotSuggestionActionKind,
  type BotSuggestionConvertInput,
  type BotSuggestionConvertTarget,
  type BotSuggestionCreateInput,
  type BotSuggestionEvidence,
  type BotSuggestionEvidenceKind,
  type BotSuggestionStatus,
  type BotSuggestionUpdateInput,
  type BotTemplateCreateInput,
  type BotToolCapability,
  type BotToolPolicy,
  type BotToolPolicyMode,
  type BotUpkeepConfig,
  type BotUpkeepFrequency,
  type BotUpkeepSetInput,
  type ModelSelection,
  type ProjectId,
} from "@t3tools/contracts";
import {
  BOT_TOOL_CAPABILITIES,
  botLookAroundCadenceIssue,
  filterBotSuggestions,
  orderBotWeekdays,
  resolveBotUpkeepWeekday,
} from "@t3tools/client-runtime/bots";

const codePointCount = (value: string) => Array.from(value).length;

/** Pairs each item with a content-derived key that stays unique when values repeat. */
export function botKeyedEntries<T>(
  items: ReadonlyArray<T>,
  keyOf: (item: T) => string,
): ReadonlyArray<{ readonly key: string; readonly item: T }> {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const base = keyOf(item);
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return { key: count === 1 ? base : `${base}#${count}`, item };
  });
}

// Contracts use Schema.isMaxLength for these, which counts UTF-16 code units.
const BOT_TOOL_ENTRY_MAX_CHARS = 100;
const BOT_TOOL_LIST_MAX = 200;
const BOT_TOOL_SERVER_LIST_MAX = 50;

export interface BotLookAroundDraft {
  readonly enabled: boolean;
  readonly weekdays: ReadonlyArray<number>;
  readonly startHour: number;
  readonly endHour: number;
  readonly intervalHours: number;
}

export function botLookAroundDraftFromConfig(config: BotLookAroundConfig): BotLookAroundDraft {
  return {
    enabled: config.enabled,
    weekdays: orderBotWeekdays(config.cadence.weekdays),
    startHour: config.cadence.startHour,
    endHour: config.cadence.endHour,
    intervalHours: config.cadence.intervalHours,
  };
}

export type BotLookAroundDraftIssue =
  | "invalid_weekday"
  | "invalid_hour"
  | "invalid_interval"
  | "no_weekdays"
  | "end_before_start";

export function botLookAroundDraftIssue(draft: BotLookAroundDraft): BotLookAroundDraftIssue | null {
  if (draft.weekdays.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) {
    return "invalid_weekday";
  }
  if (
    !Number.isInteger(draft.startHour) ||
    !Number.isInteger(draft.endHour) ||
    draft.startHour < 0 ||
    draft.startHour > 23 ||
    draft.endHour < 0 ||
    draft.endHour > 23
  ) {
    return "invalid_hour";
  }
  if (
    !Number.isInteger(draft.intervalHours) ||
    draft.intervalHours < 1 ||
    draft.intervalHours > 12
  ) {
    return "invalid_interval";
  }
  const cadence: BotLookAroundCadence = {
    weekdays: orderBotWeekdays(draft.weekdays),
    startHour: draft.startHour,
    endHour: draft.endHour,
    intervalHours: draft.intervalHours,
  };
  return botLookAroundCadenceIssue(cadence);
}

export function botLookAroundDraftToSetInput(
  botId: BotId,
  draft: BotLookAroundDraft,
): BotLookAroundSetInput | null {
  if (botLookAroundDraftIssue(draft) !== null) return null;
  return {
    botId,
    enabled: draft.enabled,
    cadence: {
      weekdays: orderBotWeekdays(draft.weekdays),
      startHour: draft.startHour,
      endHour: draft.endHour,
      intervalHours: draft.intervalHours,
    },
  };
}

export function botLookAroundDraftChanged(
  draft: BotLookAroundDraft,
  config: BotLookAroundConfig,
): boolean {
  const original = botLookAroundDraftFromConfig(config);
  return (
    draft.enabled !== original.enabled ||
    draft.startHour !== original.startHour ||
    draft.endHour !== original.endHour ||
    draft.intervalHours !== original.intervalHours ||
    orderBotWeekdays(draft.weekdays).join(",") !== original.weekdays.join(",")
  );
}

export function toggleBotLookAroundWeekday(
  weekdays: ReadonlyArray<number>,
  day: number,
): ReadonlyArray<number> {
  const current = orderBotWeekdays(weekdays);
  return current.includes(day)
    ? current.filter((value) => value !== day)
    : orderBotWeekdays([...current, day]);
}

export interface BotUpkeepDraft {
  readonly enabled: boolean;
  readonly frequency: BotUpkeepFrequency;
  readonly hour: number;
  readonly weekday: number;
}

export function botUpkeepDraftFromConfig(config: BotUpkeepConfig): BotUpkeepDraft {
  return {
    enabled: config.enabled,
    frequency: config.frequency,
    hour: config.hour,
    weekday: resolveBotUpkeepWeekday(config),
  };
}

export type BotUpkeepDraftIssue = "invalid_frequency" | "invalid_hour" | "invalid_weekday";

export function botUpkeepDraftIssue(draft: BotUpkeepDraft): BotUpkeepDraftIssue | null {
  if (draft.frequency !== "off" && draft.frequency !== "daily" && draft.frequency !== "weekly") {
    return "invalid_frequency";
  }
  if (!Number.isInteger(draft.hour) || draft.hour < 0 || draft.hour > 23) {
    return "invalid_hour";
  }
  if (!Number.isInteger(draft.weekday) || draft.weekday < 0 || draft.weekday > 6) {
    return "invalid_weekday";
  }
  return null;
}

export function botUpkeepDraftToSetInput(
  botId: BotId,
  draft: BotUpkeepDraft,
): BotUpkeepSetInput | null {
  if (botUpkeepDraftIssue(draft) !== null) return null;
  return {
    botId,
    enabled: draft.enabled,
    frequency: draft.frequency,
    hour: draft.hour,
    weekday: draft.weekday,
  };
}

export function botUpkeepDraftChanged(draft: BotUpkeepDraft, config: BotUpkeepConfig): boolean {
  const original = botUpkeepDraftFromConfig(config);
  return (
    draft.enabled !== original.enabled ||
    draft.frequency !== original.frequency ||
    draft.hour !== original.hour ||
    draft.weekday !== original.weekday
  );
}

export type BotSuggestionFilter = "all" | BotSuggestionStatus;

export function filterBotSuggestionsForPanel(
  suggestions: ReadonlyArray<BotSuggestion>,
  filter: BotSuggestionFilter,
): ReadonlyArray<BotSuggestion> {
  return filterBotSuggestions(suggestions, filter === "all" ? {} : { status: filter });
}

export const BOT_SUGGESTION_ACTION_KINDS: ReadonlyArray<BotSuggestionActionKind> = [
  "create_item",
  "start_thread",
  "review",
  "none",
];

export const BOT_SUGGESTION_EVIDENCE_KINDS: ReadonlyArray<BotSuggestionEvidenceKind> = [
  "thread",
  "item",
  "project",
  "pull_request",
  "issue",
  "note",
];

export interface BotSuggestionEvidenceDraft {
  readonly rowId: string;
  readonly kind: BotSuggestionEvidenceKind;
  readonly label: string;
  readonly url: string;
  readonly threadId?: BotSuggestion["convertedThreadId"];
  readonly itemId?: BotSuggestion["convertedItemId"];
}

export interface BotSuggestionDraft {
  readonly title: string;
  readonly summary: string;
  readonly suggestedAction: string;
  readonly suggestedActionKind: BotSuggestionActionKind;
  readonly evidence: ReadonlyArray<BotSuggestionEvidenceDraft>;
}

export function emptyBotSuggestionDraft(): BotSuggestionDraft {
  return {
    title: "",
    summary: "",
    suggestedAction: "",
    suggestedActionKind: "create_item",
    evidence: [],
  };
}

export function botSuggestionDraftFromSuggestion(suggestion: BotSuggestion): BotSuggestionDraft {
  return {
    title: suggestion.title,
    summary: suggestion.summary,
    suggestedAction: suggestion.suggestedAction,
    suggestedActionKind: suggestion.suggestedActionKind ?? "none",
    evidence: suggestion.evidence.map((evidence, index) => ({
      rowId: `existing-${index}`,
      kind: evidence.kind,
      label: evidence.label,
      url: evidence.url ?? "",
      ...(evidence.threadId === undefined ? {} : { threadId: evidence.threadId }),
      ...(evidence.itemId === undefined ? {} : { itemId: evidence.itemId }),
    })),
  };
}

export type BotSuggestionDraftIssue =
  | "title_required"
  | "title_too_long"
  | "summary_too_long"
  | "action_required"
  | "action_too_long"
  | "evidence_too_many"
  | "evidence_label_required"
  | "evidence_label_too_long"
  | "evidence_url_too_long";

export function botSuggestionDraftIssue(draft: BotSuggestionDraft): BotSuggestionDraftIssue | null {
  const title = draft.title.trim();
  if (title.length === 0) return "title_required";
  if (title.length > BOT_SUGGESTION_TITLE_MAX_CHARS) return "title_too_long";
  if (draft.summary.length > BOT_SUGGESTION_SUMMARY_MAX_CHARS) return "summary_too_long";
  const action = draft.suggestedAction.trim();
  if (action.length === 0) return "action_required";
  if (action.length > BOT_SUGGESTION_ACTION_MAX_CHARS) return "action_too_long";
  if (draft.evidence.length > BOT_SUGGESTION_EVIDENCE_MAX) return "evidence_too_many";
  for (const evidence of draft.evidence) {
    const label = evidence.label.trim();
    if (label.length === 0) return "evidence_label_required";
    if (label.length > 300) return "evidence_label_too_long";
    if (evidence.url.trim().length > 2_000) return "evidence_url_too_long";
  }
  return null;
}

function botSuggestionEvidenceFromDraft(
  evidence: BotSuggestionEvidenceDraft,
): BotSuggestionEvidence {
  const url = evidence.url.trim();
  return {
    kind: evidence.kind,
    label: evidence.label.trim(),
    ...(url.length === 0 ? {} : { url }),
    ...(evidence.threadId === undefined ? {} : { threadId: evidence.threadId }),
    ...(evidence.itemId === undefined ? {} : { itemId: evidence.itemId }),
  };
}

export function botSuggestionCreateInputFromDraft(
  botId: BotId,
  draft: BotSuggestionDraft,
  clientRequestId?: string,
): BotSuggestionCreateInput | null {
  if (botSuggestionDraftIssue(draft) !== null) return null;
  return {
    botId,
    title: draft.title.trim(),
    summary: draft.summary,
    suggestedAction: draft.suggestedAction.trim(),
    suggestedActionKind: draft.suggestedActionKind,
    evidence: draft.evidence.map(botSuggestionEvidenceFromDraft),
    ...(clientRequestId === undefined ? {} : { clientRequestId }),
  };
}

export function botSuggestionUpdateInputFromDraft(
  suggestionId: BotSuggestion["id"],
  draft: BotSuggestionDraft,
): BotSuggestionUpdateInput | null {
  if (botSuggestionDraftIssue(draft) !== null) return null;
  return {
    suggestionId,
    title: draft.title.trim(),
    summary: draft.summary,
    suggestedAction: draft.suggestedAction.trim(),
    suggestedActionKind: draft.suggestedActionKind,
    evidence: draft.evidence.map(botSuggestionEvidenceFromDraft),
  };
}

export function botSuggestionCanEdit(suggestion: Pick<BotSuggestion, "status">): boolean {
  return suggestion.status === "new";
}

export interface BotSuggestionConvertDraft {
  readonly target: BotSuggestionConvertTarget;
  readonly title: string;
  readonly body: string;
}

export function botSuggestionConvertDraftFromSuggestion(
  suggestion: BotSuggestion,
  target: BotSuggestionConvertTarget = "item",
): BotSuggestionConvertDraft {
  return { target, title: suggestion.title, body: suggestion.summary };
}

export type BotSuggestionConvertIssue = "title_required" | "title_too_long" | "body_too_long";

export function botSuggestionConvertIssue(
  draft: BotSuggestionConvertDraft,
): BotSuggestionConvertIssue | null {
  if (draft.target === "thread") return null;
  const title = draft.title.trim();
  if (title.length === 0) return "title_required";
  if (title.length > BOT_SUGGESTION_TITLE_MAX_CHARS) return "title_too_long";
  if (draft.body.length > BOT_SUGGESTION_SUMMARY_MAX_CHARS) return "body_too_long";
  return null;
}

export function botSuggestionConvertInputFromDraft(
  suggestionId: BotSuggestion["id"],
  draft: BotSuggestionConvertDraft,
  clientRequestId?: string,
): BotSuggestionConvertInput | null {
  if (botSuggestionConvertIssue(draft) !== null) return null;
  return {
    suggestionId,
    target: draft.target,
    ...(draft.target === "item" ? { title: draft.title.trim(), body: draft.body } : {}),
    ...(clientRequestId === undefined ? {} : { clientRequestId }),
  };
}

export interface BotToolPolicyDraft {
  readonly mode: BotToolPolicyMode;
  readonly readOnly: boolean;
  readonly allowedCapabilitiesMode: "all" | "custom";
  readonly allowedCapabilities: ReadonlyArray<BotToolCapability>;
  readonly deniedCapabilities: ReadonlyArray<BotToolCapability>;
  readonly allowedTools: string;
  readonly allowedMcpServers: string;
}

const orderBotCapabilities = (
  values: ReadonlyArray<BotToolCapability>,
): ReadonlyArray<BotToolCapability> =>
  BOT_TOOL_CAPABILITIES.filter((capability) => values.includes(capability));

function normalizeBotToolLines(text: string): ReadonlyArray<string> {
  const seen = new Set<string>();
  const lines: Array<string> = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    lines.push(trimmed);
  }
  return lines;
}

export type BotToolLinesIssue = "too_many" | "too_long";

export function parseBotToolLines(
  text: string,
  limit: number,
): { readonly values: ReadonlyArray<string>; readonly issue: BotToolLinesIssue | null } {
  const values = normalizeBotToolLines(text);
  if (values.length > limit) return { values, issue: "too_many" };
  if (values.some((value) => value.length > BOT_TOOL_ENTRY_MAX_CHARS)) {
    return { values, issue: "too_long" };
  }
  return { values, issue: null };
}

export function botToolPolicyDraftFromPolicy(policy: BotToolPolicy): BotToolPolicyDraft {
  return {
    mode: policy.mode,
    readOnly: policy.readOnly === true,
    allowedCapabilitiesMode: policy.allowedCapabilities === undefined ? "all" : "custom",
    allowedCapabilities: orderBotCapabilities(policy.allowedCapabilities ?? []),
    deniedCapabilities: orderBotCapabilities(policy.deniedCapabilities ?? []),
    allowedTools: (policy.allowedTools ?? []).join("\n"),
    allowedMcpServers: (policy.allowedMcpServers ?? []).join("\n"),
  };
}

export type BotToolPolicyDraftIssue =
  | "capability_conflict"
  | "override_requires_capability"
  | "too_many_tools"
  | "tool_name_too_long"
  | "too_many_mcp_servers"
  | "mcp_server_too_long";

export function botToolPolicyDraftIssue(draft: BotToolPolicyDraft): BotToolPolicyDraftIssue | null {
  const allowed = new Set(draft.allowedCapabilities);
  if (draft.deniedCapabilities.some((capability) => allowed.has(capability))) {
    return "capability_conflict";
  }
  if (
    draft.mode === "override" &&
    draft.allowedCapabilitiesMode === "custom" &&
    draft.allowedCapabilities.length === 0
  ) {
    return "override_requires_capability";
  }
  const tools = parseBotToolLines(draft.allowedTools, BOT_TOOL_LIST_MAX);
  if (tools.issue === "too_many") return "too_many_tools";
  if (tools.issue === "too_long") return "tool_name_too_long";
  const servers = parseBotToolLines(draft.allowedMcpServers, BOT_TOOL_SERVER_LIST_MAX);
  if (servers.issue === "too_many") return "too_many_mcp_servers";
  if (servers.issue === "too_long") return "mcp_server_too_long";
  return null;
}

export function botToolPolicyDraftToPolicy(draft: BotToolPolicyDraft): BotToolPolicy | null {
  if (botToolPolicyDraftIssue(draft) !== null) return null;
  const allowedTools = normalizeBotToolLines(draft.allowedTools);
  const allowedMcpServers = normalizeBotToolLines(draft.allowedMcpServers);
  const denied = orderBotCapabilities(draft.deniedCapabilities);
  return {
    mode: draft.mode,
    readOnly: draft.readOnly,
    ...(draft.allowedCapabilitiesMode === "custom"
      ? { allowedCapabilities: orderBotCapabilities(draft.allowedCapabilities) }
      : {}),
    ...(denied.length === 0 ? {} : { deniedCapabilities: denied }),
    ...(allowedTools.length === 0 ? {} : { allowedTools }),
    ...(allowedMcpServers.length === 0 ? {} : { allowedMcpServers }),
  };
}

function botToolPolicyDraftEquals(left: BotToolPolicyDraft, right: BotToolPolicyDraft): boolean {
  return (
    left.mode === right.mode &&
    left.readOnly === right.readOnly &&
    left.allowedCapabilitiesMode === right.allowedCapabilitiesMode &&
    orderBotCapabilities(left.allowedCapabilities).join(",") ===
      orderBotCapabilities(right.allowedCapabilities).join(",") &&
    orderBotCapabilities(left.deniedCapabilities).join(",") ===
      orderBotCapabilities(right.deniedCapabilities).join(",") &&
    normalizeBotToolLines(left.allowedTools).join("\n") ===
      normalizeBotToolLines(right.allowedTools).join("\n") &&
    normalizeBotToolLines(left.allowedMcpServers).join("\n") ===
      normalizeBotToolLines(right.allowedMcpServers).join("\n")
  );
}

export function botToolPolicyDraftChanged(draft: BotToolPolicyDraft, policy: BotToolPolicy) {
  return !botToolPolicyDraftEquals(draft, botToolPolicyDraftFromPolicy(policy));
}

export function toggleBotCapability(
  capabilities: ReadonlyArray<BotToolCapability>,
  capability: BotToolCapability,
): ReadonlyArray<BotToolCapability> {
  return capabilities.includes(capability)
    ? capabilities.filter((value) => value !== capability)
    : orderBotCapabilities([...capabilities, capability]);
}

export interface BotSkillDraft {
  readonly name: string;
  readonly content: string;
}

export type BotSkillDraftIssue =
  | "name_required"
  | "name_too_long"
  | "name_invalid"
  | "name_exists"
  | "content_too_long"
  | "content_too_large"
  | "content_has_nul";

export function botSkillDraftIssue(
  draft: BotSkillDraft,
  existingNames: ReadonlyArray<string> = [],
): BotSkillDraftIssue | null {
  const name = draft.name.trim();
  if (name.length === 0) return "name_required";
  if (name.length > BOT_SKILL_NAME_MAX_CHARS) return "name_too_long";
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) return "name_invalid";
  if (existingNames.includes(name)) return "name_exists";
  if (draft.content.includes("\u0000")) return "content_has_nul";
  if (draft.content.length > BOT_SKILL_FILE_MAX_CHARS) return "content_too_long";
  if (new TextEncoder().encode(draft.content).length > BOT_SKILL_FILE_MAX_BYTES) {
    return "content_too_large";
  }
  return null;
}

export function botSkillContentStats(content: string): {
  readonly chars: number;
  readonly bytes: number;
} {
  return {
    chars: content.length,
    bytes: new TextEncoder().encode(content).length,
  };
}

export function botSkillDraftToWriteInput(
  botId: BotId,
  draft: BotSkillDraft,
  existingNames: ReadonlyArray<string> = [],
): { readonly botId: BotId; readonly name: string; readonly content: string } | null {
  if (botSkillDraftIssue(draft, existingNames) !== null) return null;
  return { botId, name: draft.name.trim(), content: draft.content };
}

export interface BotTemplateCreateDraft {
  readonly templateId: string | null;
  readonly name: string;
  readonly slug?: string;
  readonly avatar?: string;
  readonly projectId: string;
}

export function botTemplateCreateInput(
  draft: BotTemplateCreateDraft,
  modelSelection: ModelSelection | null,
  clientRequestId?: string,
): BotTemplateCreateInput | null {
  const templateId = draft.templateId?.trim() ?? "";
  const projectId = draft.projectId.trim();
  const name = draft.name.trim();
  const slug = draft.slug?.trim().toLowerCase().replace(/^@+/, "") ?? "";
  const avatar = draft.avatar?.trim() ?? "";
  if (templateId.length === 0 || projectId.length === 0 || modelSelection === null) return null;
  if (name.length > 100) return null;
  return {
    templateId,
    ...(name.length === 0 ? {} : { name }),
    ...(slug.length === 0 ? {} : { slug }),
    ...(avatar.length === 0 ? {} : { avatar }),
    homeProjectId: projectId as ProjectId,
    modelSelection,
    ...(clientRequestId === undefined ? {} : { clientRequestId }),
  };
}

export type BotMemoryProposalIssue = "empty" | "too_long" | "has_nul";

export function botMemoryProposalIssue(content: string): BotMemoryProposalIssue | null {
  if (content.includes("\u0000")) return "has_nul";
  if (codePointCount(content) > BOT_MEMORY_MAX_CHARS) return "too_long";
  if (content.trim().length === 0) return "empty";
  return null;
}

export type BotAutomationReasonCode =
  | "disabled"
  | "busy"
  | "tool_policy"
  | "bots_disabled"
  | "no_new_conversations"
  | "proposal_required"
  | "not_due";

const BOT_AUTOMATION_REASON_CODES: ReadonlySet<string> = new Set<BotAutomationReasonCode>([
  "disabled",
  "busy",
  "tool_policy",
  "bots_disabled",
  "no_new_conversations",
  "proposal_required",
  "not_due",
]);

export function botAutomationReasonCode(
  reason: string | undefined,
): BotAutomationReasonCode | null {
  return reason !== undefined && BOT_AUTOMATION_REASON_CODES.has(reason)
    ? (reason as BotAutomationReasonCode)
    : null;
}

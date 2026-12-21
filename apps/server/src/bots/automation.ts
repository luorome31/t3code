import * as DateTime from "effect/DateTime";
import type {
  BotAutomationRunStatus,
  BotAutomationRunTrigger,
  BotId,
  BotLookAroundCadence,
  BotLookAroundConfig,
  BotRunAutomationKind,
  BotRunId,
  BotSuggestionId,
  BotThreadAssociation,
  BotToolCapability,
  BotToolPolicy,
  BotUpkeepConfig,
  EffectiveBotToolPolicy,
} from "@t3tools/contracts";
import {
  BOT_DEFAULT_TOOL_POLICY,
  BOT_LOOK_AROUND_DEFAULT_CADENCE,
  BOT_MEMORY_MAX_CHARS,
  BOT_UPKEEP_DEFAULT_CONFIG,
} from "@t3tools/contracts";

const ALL_BOT_TOOL_CAPABILITIES: ReadonlyArray<BotToolCapability> = [
  "look_around",
  "memory_upkeep",
  "skills",
  "items",
  "messaging",
  "templates",
  "suggestions",
  "threads",
  "tool_policy",
];

export const defaultLookAroundConfig = (): BotLookAroundConfig => ({
  enabled: true,
  cadence: {
    ...BOT_LOOK_AROUND_DEFAULT_CADENCE,
    weekdays: [...BOT_LOOK_AROUND_DEFAULT_CADENCE.weekdays],
  },
});

export const defaultUpkeepConfig = (): BotUpkeepConfig => ({
  enabled: BOT_UPKEEP_DEFAULT_CONFIG.enabled,
  frequency: BOT_UPKEEP_DEFAULT_CONFIG.frequency,
  hour: BOT_UPKEEP_DEFAULT_CONFIG.hour,
});

const slotHourMatches = (hour: number, cadence: BotLookAroundCadence) =>
  hour >= cadence.startHour &&
  hour <= cadence.endHour &&
  (hour - cadence.startHour) % cadence.intervalHours === 0;

/** The next look-around slot strictly after `from`, in the DateTime's own zone. */
export function nextLookAroundRunAt(
  cadence: BotLookAroundCadence,
  from: DateTime.DateTime,
): DateTime.DateTime | null {
  const weekdays = new Set(cadence.weekdays);
  if (weekdays.size === 0) return null;
  for (let offset = 0; offset <= 8; offset += 1) {
    const day = DateTime.add(from, { days: offset });
    if (!weekdays.has(DateTime.toParts(day).weekDay)) continue;
    for (let hour = cadence.startHour; hour <= cadence.endHour; hour += 1) {
      if (!slotHourMatches(hour, cadence)) continue;
      const candidate = DateTime.setParts(day, {
        hour,
        minute: 0,
        second: 0,
        millisecond: 0,
      });
      if (DateTime.toEpochMillis(candidate) > DateTime.toEpochMillis(from)) return candidate;
    }
  }
  return null;
}

/** Every look-around slot in the eight days up to and including `now`, newest first. */
function recentLookAroundSlots(
  cadence: BotLookAroundCadence,
  now: DateTime.DateTime,
): ReadonlyArray<DateTime.DateTime> {
  const weekdays = new Set(cadence.weekdays);
  if (weekdays.size === 0) return [];
  const slots: Array<DateTime.DateTime> = [];
  for (let offset = 8; offset >= 0; offset -= 1) {
    const day = DateTime.add(now, { days: -offset });
    if (!weekdays.has(DateTime.toParts(day).weekDay)) continue;
    for (let hour = cadence.startHour; hour <= cadence.endHour; hour += 1) {
      if (!slotHourMatches(hour, cadence)) continue;
      const candidate = DateTime.setParts(day, {
        hour,
        minute: 0,
        second: 0,
        millisecond: 0,
      });
      if (DateTime.toEpochMillis(candidate) <= DateTime.toEpochMillis(now)) slots.push(candidate);
    }
  }
  return slots.toReversed();
}

export interface LookAroundDue {
  readonly due: boolean;
  readonly slot: DateTime.DateTime | null;
  readonly missedSlots: number;
}

/** At most one catch-up is due per latest slot; missed slots are counted, not queued. */
export function lookAroundDue(
  cadence: BotLookAroundCadence,
  lastRunAt: string | undefined,
  lastAttemptAt: string | undefined,
  now: DateTime.DateTime,
): LookAroundDue {
  const latest = recentLookAroundSlots(cadence, now)[0] ?? null;
  if (latest === null) return { due: false, slot: null, missedSlots: 0 };
  const latestMs = DateTime.toEpochMillis(latest);
  const attemptedMs = lastAttemptAt === undefined ? null : Date.parse(lastAttemptAt);
  const ranMs = lastRunAt === undefined ? null : Date.parse(lastRunAt);
  if (attemptedMs !== null && attemptedMs >= latestMs) {
    return { due: false, slot: latest, missedSlots: 0 };
  }
  const referenceMs = ranMs ?? attemptedMs;
  const missedSlots =
    referenceMs === null
      ? 1
      : recentLookAroundSlots(cadence, now).filter(
          (slot) => DateTime.toEpochMillis(slot) > referenceMs,
        ).length;
  return { due: true, slot: latest, missedSlots: Math.max(1, missedSlots) };
}

function mostRecentUpkeepOccurrence(
  config: BotUpkeepConfig,
  now: DateTime.DateTime,
): DateTime.DateTime | null {
  if (!config.enabled || config.frequency === "off") return null;
  if (config.frequency === "daily") {
    for (let offset = 0; offset <= 8; offset += 1) {
      const day = DateTime.add(now, { days: -offset });
      const candidate = DateTime.setParts(day, {
        hour: config.hour,
        minute: 0,
        second: 0,
        millisecond: 0,
      });
      if (DateTime.toEpochMillis(candidate) <= DateTime.toEpochMillis(now)) return candidate;
    }
    return null;
  }
  const weekday = config.weekday ?? 1;
  for (let offset = 0; offset <= 14; offset += 1) {
    const day = DateTime.add(now, { days: -offset });
    if (DateTime.toParts(day).weekDay !== weekday) continue;
    const candidate = DateTime.setParts(day, {
      hour: config.hour,
      minute: 0,
      second: 0,
      millisecond: 0,
    });
    if (DateTime.toEpochMillis(candidate) <= DateTime.toEpochMillis(now)) return candidate;
  }
  return null;
}

export interface UpkeepDue {
  readonly due: boolean;
  readonly occurrence: DateTime.DateTime | null;
  readonly trigger: "scheduled" | "catch_up";
}

export function upkeepDue(
  config: BotUpkeepConfig,
  lastRunAt: string | undefined,
  lastAttemptAt: string | undefined,
  now: DateTime.DateTime,
): UpkeepDue {
  const occurrence = mostRecentUpkeepOccurrence(config, now);
  if (occurrence === null) return { due: false, occurrence: null, trigger: "scheduled" };
  const occurrenceMs = DateTime.toEpochMillis(occurrence);
  const attemptedMs = lastAttemptAt === undefined ? null : Date.parse(lastAttemptAt);
  if (attemptedMs !== null && attemptedMs >= occurrenceMs) {
    return { due: false, occurrence, trigger: "scheduled" };
  }
  const ranMs = lastRunAt === undefined ? null : Date.parse(lastRunAt);
  const missedMultiple = ranMs !== null && occurrenceMs - ranMs > 36 * 60 * 60 * 1_000;
  return {
    due: true,
    occurrence,
    trigger: missedMultiple ? "catch_up" : "scheduled",
  };
}

export function nextUpkeepRunAt(
  config: BotUpkeepConfig,
  from: DateTime.DateTime,
): DateTime.DateTime | null {
  if (!config.enabled || config.frequency === "off") return null;
  if (config.frequency === "daily") {
    for (let offset = 0; offset <= 2; offset += 1) {
      const day = DateTime.add(from, { days: offset });
      const candidate = DateTime.setParts(day, {
        hour: config.hour,
        minute: 0,
        second: 0,
        millisecond: 0,
      });
      if (DateTime.toEpochMillis(candidate) > DateTime.toEpochMillis(from)) return candidate;
    }
    return null;
  }
  const weekday = config.weekday ?? 1;
  for (let offset = 0; offset <= 8; offset += 1) {
    const day = DateTime.add(from, { days: offset });
    if (DateTime.toParts(day).weekDay !== weekday) continue;
    const candidate = DateTime.setParts(day, {
      hour: config.hour,
      minute: 0,
      second: 0,
      millisecond: 0,
    });
    if (DateTime.toEpochMillis(candidate) > DateTime.toEpochMillis(from)) return candidate;
  }
  return null;
}

export function memoryProposalValidationMessage(content: string): string | null {
  if (content.includes("\u0000")) return "Memory proposal contains a NUL character.";
  if (Array.from(content).length > BOT_MEMORY_MAX_CHARS) {
    return `Memory proposal exceeds ${BOT_MEMORY_MAX_CHARS} characters.`;
  }
  if (content.trim().length === 0) return "Memory proposal must not be empty.";
  return null;
}

export interface EnvironmentToolDefaults {
  readonly readOnly?: boolean;
  readonly allowedTools?: ReadonlyArray<string>;
  readonly allowedCapabilities?: ReadonlyArray<BotToolCapability>;
}

/**
 * Resolves a bot policy under the environment defaults. Environment allow-lists
 * and read-only are a ceiling for both inherit and override policies.
 */
export function resolveEffectiveToolPolicy(
  policy: BotToolPolicy | null | undefined,
  environmentDefaults: EnvironmentToolDefaults = {},
): EffectiveBotToolPolicy {
  const resolved: BotToolPolicy = policy ?? BOT_DEFAULT_TOOL_POLICY;
  const envReadOnly = environmentDefaults.readOnly === true;
  const envCapabilities = environmentDefaults.allowedCapabilities ?? ALL_BOT_TOOL_CAPABILITIES;
  const envTools = environmentDefaults.allowedTools;

  const denied = resolved.deniedCapabilities ?? [];
  const deniedSet = new Set<BotToolCapability>(denied);
  const requestedCapabilities = resolved.allowedCapabilities ?? ALL_BOT_TOOL_CAPABILITIES;
  const allowedCapabilities: ReadonlyArray<BotToolCapability> = ALL_BOT_TOOL_CAPABILITIES.filter(
    (capability) =>
      envCapabilities.includes(capability) &&
      requestedCapabilities.includes(capability) &&
      !deniedSet.has(capability),
  );

  let allowedTools: Array<string> | undefined;
  if (envTools !== undefined) {
    allowedTools =
      resolved.allowedTools === undefined
        ? [...envTools]
        : resolved.allowedTools.filter((tool) => envTools.includes(tool));
  } else if (resolved.allowedTools !== undefined) {
    allowedTools = [...resolved.allowedTools];
  }

  const allowedMcpServers =
    resolved.allowedMcpServers === undefined ? undefined : [...resolved.allowedMcpServers];

  return {
    mode: resolved.mode,
    readOnly: envReadOnly || resolved.readOnly === true,
    ...(allowedTools === undefined ? {} : { allowedTools }),
    ...(allowedMcpServers === undefined ? {} : { allowedMcpServers }),
    allowedCapabilities,
    deniedCapabilities: [...denied],
  };
}

const VALID_TOOL_PATTERN = /^[A-Za-z0-9_.:/*-]+$/;

function matchesBotToolPattern(pattern: string, toolName: string): boolean {
  if (pattern === toolName) return true;
  if (!pattern.includes("*")) return false;
  const parts = pattern.split("*");
  let cursor = 0;
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index]!;
    if (part.length === 0) continue;
    if (index === 0) {
      if (!toolName.startsWith(part)) return false;
      cursor = part.length;
    } else if (index === parts.length - 1) {
      if (!toolName.endsWith(part) || toolName.length - part.length < cursor) return false;
      cursor = toolName.length;
    } else {
      const found = toolName.indexOf(part, cursor);
      if (found === -1) return false;
      cursor = found + part.length;
    }
  }
  return true;
}

export function botToolCapabilityForMcpTool(toolName: string): BotToolCapability | undefined {
  if (
    toolName === "bot_list" ||
    toolName === "bot_get" ||
    toolName === "bot_run_list" ||
    toolName === "bot_dispatch_work" ||
    toolName.startsWith("t3_thread_") ||
    toolName === "create_threads" ||
    toolName === "delegate_task" ||
    toolName === "task_status" ||
    toolName === "task_cancel" ||
    toolName === "t3_pending_request" ||
    toolName === "t3_queue" ||
    toolName === "t3_workflow_stop" ||
    toolName === "t3_background_wait"
  ) {
    return "threads";
  }
  if (toolName.startsWith("bot_group_item_") || toolName.startsWith("bot_item_")) {
    return "items";
  }
  if (
    toolName === "send_to_user" ||
    toolName === "bot_send" ||
    toolName === "bot_switch_agent" ||
    toolName === "bot_mention" ||
    toolName.startsWith("bot_group_")
  ) {
    return "messaging";
  }
  if (toolName.startsWith("bot_look_around_")) return "look_around";
  if (toolName.startsWith("bot_suggestion_")) return "suggestions";
  if (toolName.startsWith("bot_upkeep_") || toolName === "bot_memory_append") {
    return "memory_upkeep";
  }
  if (toolName.startsWith("bot_template_") || toolName.startsWith("bot_import_")) {
    return "templates";
  }
  if (toolName.startsWith("bot_skill_")) return "skills";
  if (toolName.startsWith("bot_tool_policy_")) return "tool_policy";
  return undefined;
}

export function botToolPolicyValidationMessage(policy: BotToolPolicy): string | null {
  const allowed = new Set(policy.allowedCapabilities ?? []);
  const denied = policy.deniedCapabilities ?? [];
  if (denied.some((capability) => allowed.has(capability))) {
    return "A capability cannot be both allowed and denied.";
  }
  if (policy.mode === "override" && policy.allowedCapabilities !== undefined) {
    if (policy.allowedCapabilities.length === 0) {
      return "An override policy must allow at least one capability or omit allowedCapabilities.";
    }
  }
  if (policy.allowedTools !== undefined) {
    const seen = new Set<string>();
    for (const entry of policy.allowedTools) {
      const trimmed = entry.trim();
      if (trimmed.length === 0 || trimmed !== entry || !VALID_TOOL_PATTERN.test(trimmed)) {
        return `Invalid tool name or pattern in allowedTools: ${entry}`;
      }
      if (seen.has(trimmed)) {
        return `Duplicate entry in allowedTools: ${trimmed}`;
      }
      seen.add(trimmed);
    }
  }
  if (policy.allowedMcpServers !== undefined) {
    const seen = new Set<string>();
    for (const server of policy.allowedMcpServers) {
      const trimmed = server.trim();
      if (trimmed.length === 0 || trimmed !== server || /[\s\u0000-\u001f]/.test(trimmed)) {
        return `Invalid MCP server name in allowedMcpServers: ${server}`;
      }
      if (seen.has(trimmed)) {
        return `Duplicate entry in allowedMcpServers: ${trimmed}`;
      }
      seen.add(trimmed);
    }
  }
  return null;
}

export function botToolDeniedReason(
  effective: EffectiveBotToolPolicy,
  input: {
    readonly toolName?: string;
    readonly capability?: BotToolCapability | undefined;
    readonly write?: boolean;
  },
): string | null {
  if (input.write === true && effective.readOnly) {
    return `Tool policy is read-only, so ${input.toolName ?? input.capability ?? "this tool"} cannot change anything.`;
  }
  if (
    input.capability !== undefined &&
    (effective.deniedCapabilities.includes(input.capability) ||
      !effective.allowedCapabilities.includes(input.capability))
  ) {
    return `Tool policy does not allow the ${input.capability} capability.`;
  }
  if (
    input.toolName !== undefined &&
    effective.allowedTools !== undefined &&
    !effective.allowedTools.some((pattern) => matchesBotToolPattern(pattern, input.toolName!))
  ) {
    return `Tool policy does not allow the ${input.toolName} tool.`;
  }
  return null;
}

/** Bot entry tools kept visible to normal coding threads. */
export const NORMAL_THREAD_BOT_TOOLS: ReadonlySet<string> = new Set([
  "bot_list",
  "bot_get",
  "bot_create",
  "bot_send",
]);

const HUMAN_ONLY_BOT_TOOLS: ReadonlySet<string> = new Set([
  "bot_import_inspect",
  "bot_import_apply",
  "bot_tool_policy_set",
  "bot_group_create",
  "bot_group_update",
  "bot_group_delete",
  "bot_group_member_add",
  "bot_group_member_remove",
  "bot_group_room_create",
  "bot_group_room_delete",
  "bot_group_message_send",
]);

/** Bot tools whose handlers always reject calling bot threads. */
export const BOT_THREAD_HIDDEN_BOT_TOOLS: ReadonlySet<string> = new Set([
  ...HUMAN_ONLY_BOT_TOOLS,
  "bot_create",
]);

export function isBotMcpTool(toolName: string): boolean {
  return toolName.startsWith("bot_");
}

export function isBotGroupMcpTool(toolName: string): boolean {
  return toolName.startsWith("bot_group_");
}

export type BotMcpVisibilityCaller =
  | { readonly kind: "outside_client" }
  | { readonly kind: "normal_thread" }
  | {
      readonly kind: "bot_thread";
      readonly association: Pick<BotThreadAssociation, "groupId" | "roomId"> & {
        readonly kind?: BotThreadAssociation["kind"];
      };
      readonly policy: EffectiveBotToolPolicy;
    }
  | { readonly kind: "error" };

export function isMcpToolVisibleForBotContext(input: {
  readonly toolName: string;
  readonly readOnly: boolean;
  readonly botsEnabled: boolean;
  readonly caller: BotMcpVisibilityCaller;
}): boolean {
  const isBotTool = isBotMcpTool(input.toolName);
  if (isBotTool && !input.botsEnabled) return false;
  switch (input.caller.kind) {
    case "outside_client":
      return true;
    case "error":
      return isBotTool ? false : input.readOnly;
    case "normal_thread":
      return !isBotTool || NORMAL_THREAD_BOT_TOOLS.has(input.toolName);
    case "bot_thread":
      if (isBotTool) {
        if (BOT_THREAD_HIDDEN_BOT_TOOLS.has(input.toolName)) return false;
        if (input.toolName === "bot_dispatch_work" && input.caller.association.kind !== "home") {
          return false;
        }
        if (isBotGroupMcpTool(input.toolName)) {
          if (input.caller.association.groupId === undefined) return false;
          if (
            input.toolName === "bot_group_mention" &&
            input.caller.association.roomId === undefined
          ) {
            return false;
          }
        }
      }
      return (
        botToolDeniedReason(input.caller.policy, {
          toolName: input.toolName,
          capability: botToolCapabilityForMcpTool(input.toolName),
          write: !input.readOnly,
        }) === null
      );
  }
}

export interface BotAutomationSweepOutcome {
  readonly botId: BotId;
  readonly kind: BotRunAutomationKind;
  readonly status: BotAutomationRunStatus;
  readonly trigger: BotAutomationRunTrigger;
  readonly reason?: string;
  readonly runId?: BotRunId;
  readonly suggestionIds?: ReadonlyArray<BotSuggestionId>;
  readonly applied?: boolean;
}

export interface BotAutomationSweepResult {
  readonly botsEnabled: boolean;
  readonly outcomes: ReadonlyArray<BotAutomationSweepOutcome>;
}

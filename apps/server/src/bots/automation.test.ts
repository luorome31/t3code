import { assert, it } from "@effect/vitest";
import type { BotToolPolicy } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import {
  BOT_THREAD_HIDDEN_BOT_TOOLS,
  NORMAL_THREAD_BOT_TOOLS,
  botToolCapabilityForMcpTool,
  botToolDeniedReason,
  botToolPolicyValidationMessage,
  defaultLookAroundConfig,
  defaultUpkeepConfig,
  isBotGroupMcpTool,
  isBotMcpTool,
  isMcpToolVisibleForBotContext,
  lookAroundDue,
  memoryProposalValidationMessage,
  nextLookAroundRunAt,
  nextUpkeepRunAt,
  resolveEffectiveToolPolicy,
  upkeepDue,
} from "./automation.ts";

const at = (input: {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute?: number;
}) =>
  DateTime.makeZonedUnsafe(
    {
      year: input.year,
      month: input.month,
      day: input.day,
      hour: input.hour,
      minute: input.minute ?? 0,
      second: 0,
      millisecond: 0,
    },
    { timeZone: "UTC", adjustForTimeZone: true },
  );

const fallbackPolicy: BotToolPolicy = { mode: "inherit" };

it("computes look-around slots on weekdays within the configured window", () => {
  const cadence = defaultLookAroundConfig().cadence;
  assert.equal(
    nextLookAroundRunAt(cadence, at({ year: 2026, month: 11, day: 2, hour: 7 }))?.pipe(
      DateTime.formatIso,
    ),
    "2026-11-02T08:00:00.000Z",
  );
  assert.equal(
    nextLookAroundRunAt(cadence, at({ year: 2026, month: 11, day: 2, hour: 12 }))?.pipe(
      DateTime.formatIso,
    ),
    "2026-11-02T16:00:00.000Z",
  );
  // Friday after the last slot rolls to Monday.
  assert.equal(
    nextLookAroundRunAt(cadence, at({ year: 2026, month: 11, day: 6, hour: 21 }))?.pipe(
      DateTime.formatIso,
    ),
    "2026-11-09T08:00:00.000Z",
  );
});

it("reports at most one catch-up when scheduled look-around slots were missed", () => {
  const cadence = defaultLookAroundConfig().cadence;
  const mondayMorning = at({ year: 2026, month: 11, day: 2, hour: 9 });
  assert.deepEqual(lookAroundDue(cadence, undefined, undefined, mondayMorning), {
    due: true,
    slot: at({ year: 2026, month: 11, day: 2, hour: 8 }),
    missedSlots: 1,
  });
  assert.isFalse(
    lookAroundDue(cadence, "2026-11-02T08:00:00.000Z", "2026-11-02T08:00:00.000Z", mondayMorning)
      .due,
  );
  const tuesday = at({ year: 2026, month: 11, day: 3, hour: 13 });
  const catchUp = lookAroundDue(
    cadence,
    "2026-11-02T08:00:00.000Z",
    "2026-11-02T08:00:00.000Z",
    tuesday,
  );
  assert.isTrue(catchUp.due);
  assert.isAtLeast(catchUp.missedSlots, 2);
});

it("computes nightly upkeep and flags a missed night as one catch-up", () => {
  const config = defaultUpkeepConfig();
  assert.equal(
    nextUpkeepRunAt(config, at({ year: 2026, month: 11, day: 2, hour: 4 }))?.pipe(
      DateTime.formatIso,
    ),
    "2026-11-03T03:00:00.000Z",
  );
  const due = upkeepDue(
    config,
    undefined,
    undefined,
    at({ year: 2026, month: 11, day: 2, hour: 4 }),
  );
  assert.isTrue(due.due);
  assert.equal(due.trigger, "scheduled");
  assert.isFalse(
    upkeepDue(
      config,
      undefined,
      "2026-11-02T03:30:00.000Z",
      at({ year: 2026, month: 11, day: 2, hour: 4 }),
    ).due,
  );
  const catchUp = upkeepDue(
    config,
    "2026-11-01T03:10:00.000Z",
    "2026-11-01T03:10:00.000Z",
    at({ year: 2026, month: 11, day: 3, hour: 4 }),
  );
  assert.isTrue(catchUp.due);
  assert.equal(catchUp.trigger, "catch_up");
  assert.equal(
    nextUpkeepRunAt(
      { enabled: true, frequency: "weekly", hour: 3, weekday: 1 },
      at({ year: 2026, month: 11, day: 2, hour: 4 }),
    )?.pipe(DateTime.formatIso),
    "2026-11-09T03:00:00.000Z",
  );
});

it("validates memory proposals by size and format", () => {
  assert.isNull(memoryProposalValidationMessage("# Memory\n\n- prefers small diffs\n"));
  assert.isNotNull(memoryProposalValidationMessage("   \n"));
  assert.isNotNull(memoryProposalValidationMessage("bad\u0000note"));
  assert.isNotNull(memoryProposalValidationMessage("x".repeat(128_001)));
});

it("resolves inherit and override tool policies under the environment ceiling", () => {
  const environment = {
    readOnly: true,
    allowedTools: ["bot_item_list", "bot_skill_list"],
    allowedCapabilities: ["items", "skills"] as const,
  };
  const inherited = resolveEffectiveToolPolicy(
    {
      mode: "inherit",
      allowedTools: ["bot_skill_list", "bot_send"],
      allowedCapabilities: ["skills", "messaging"],
      deniedCapabilities: [],
    },
    environment,
  );
  assert.isTrue(inherited.readOnly);
  assert.deepEqual(inherited.allowedTools, ["bot_skill_list"]);
  assert.deepEqual(inherited.allowedCapabilities, ["skills"]);
  assert.deepEqual(
    resolveEffectiveToolPolicy(
      {
        mode: "override",
        allowedCapabilities: ["items", "messaging"],
        allowedTools: ["bot_item_list", "bot_send"],
      },
      environment,
    ),
    {
      mode: "override",
      readOnly: true,
      allowedTools: ["bot_item_list"],
      allowedCapabilities: ["items"],
      deniedCapabilities: [],
    },
  );

  const readOnly = resolveEffectiveToolPolicy({ mode: "override", readOnly: true });
  assert.include(
    botToolDeniedReason(readOnly, { toolName: "bot_send", capability: "messaging", write: true }) ??
      "",
    "read-only",
  );
  const limited = resolveEffectiveToolPolicy({
    mode: "override",
    allowedTools: ["bot_item_list"],
    allowedCapabilities: ["items"],
  });
  assert.isNull(
    botToolDeniedReason(limited, { toolName: "bot_item_list", capability: "items", write: false }),
  );
  assert.isNotNull(
    botToolDeniedReason(limited, { toolName: "bot_send", capability: "messaging", write: true }),
  );
  assert.isNotNull(botToolDeniedReason(limited, { toolName: "bot_run_list", capability: "items" }));
  assert.isNull(
    botToolDeniedReason(resolveEffectiveToolPolicy(fallbackPolicy), { capability: "items" }),
  );
});

it("rejects contradictory tool policies and validates allowedTools patterns", () => {
  assert.isNotNull(
    botToolPolicyValidationMessage({
      mode: "override",
      allowedCapabilities: ["items"],
      deniedCapabilities: ["items"],
    }),
  );
  assert.isNotNull(botToolPolicyValidationMessage({ mode: "override", allowedCapabilities: [] }));
  assert.isNotNull(
    botToolPolicyValidationMessage({ mode: "override", allowedTools: ["bad tool"] }),
  );
  assert.isNotNull(
    botToolPolicyValidationMessage({
      mode: "override",
      allowedTools: ["t3_thread_*", "t3_thread_*"],
    }),
  );
  assert.isNotNull(
    botToolPolicyValidationMessage({ mode: "override", allowedMcpServers: ["bad server"] }),
  );
  assert.isNull(
    botToolPolicyValidationMessage({
      mode: "override",
      allowedTools: ["t3_thread_*", "preview_open"],
    }),
  );
  assert.isNull(botToolPolicyValidationMessage({ mode: "inherit" }));

  const wildcard = resolveEffectiveToolPolicy({
    mode: "override",
    allowedTools: ["t3_thread_*"],
  });
  assert.isNull(botToolDeniedReason(wildcard, { toolName: "t3_thread_list", write: false }));
  assert.isNotNull(botToolDeniedReason(wildcard, { toolName: "preview_open", write: true }));
});

it("scopes bot MCP tool visibility by botsEnabled, caller kind, group/room, and tool policy", () => {
  const defaultPolicy = resolveEffectiveToolPolicy(null);
  const readOnlyPolicy = resolveEffectiveToolPolicy({ mode: "override", readOnly: true });
  const restrictedPolicy = resolveEffectiveToolPolicy({
    mode: "override",
    allowedTools: ["bot_list", "bot_group_*", "t3_thread_list"],
    deniedCapabilities: ["items"],
  });
  const check = (
    toolName: string,
    readOnly: boolean,
    botsEnabled: boolean,
    caller: Parameters<typeof isMcpToolVisibleForBotContext>[0]["caller"],
  ) => isMcpToolVisibleForBotContext({ toolName, readOnly, botsEnabled, caller });

  assert.isTrue(isBotMcpTool("bot_list"));
  assert.isTrue(isBotMcpTool("bot_dispatch_work"));
  assert.isFalse(isBotMcpTool("t3_thread_list"));
  assert.equal(botToolCapabilityForMcpTool("bot_dispatch_work"), "threads");
  assert.isTrue(isBotGroupMcpTool("bot_group_list"));
  assert.isFalse(isBotGroupMcpTool("bot_list"));
  assert.deepEqual([...NORMAL_THREAD_BOT_TOOLS].sort(), [
    "bot_create",
    "bot_get",
    "bot_list",
    "bot_send",
  ]);
  assert.isTrue(BOT_THREAD_HIDDEN_BOT_TOOLS.has("bot_create"));
  assert.isTrue(BOT_THREAD_HIDDEN_BOT_TOOLS.has("bot_import_inspect"));
  assert.isTrue(BOT_THREAD_HIDDEN_BOT_TOOLS.has("bot_group_create"));

  // botsEnabled=false hides every bot_* tool for every caller, leaving non-bot tools unaffected.
  for (const caller of [
    { kind: "outside_client" as const },
    { kind: "normal_thread" as const },
    {
      kind: "bot_thread" as const,
      association: { kind: "home" as const },
      policy: defaultPolicy,
    },
    {
      kind: "bot_thread" as const,
      association: { groupId: "g" as never, roomId: "r" as never },
      policy: defaultPolicy,
    },
    { kind: "error" as const },
  ]) {
    assert.isFalse(check("bot_list", true, false, caller));
    assert.isFalse(check("bot_dispatch_work", false, false, caller));
    assert.isFalse(check("bot_import_inspect", true, false, caller));
    assert.isFalse(check("bot_group_mention", false, false, caller));
    assert.isTrue(check("t3_thread_list", true, false, caller));
  }
  assert.isTrue(check("t3_thread_send", false, false, { kind: "outside_client" }));
  assert.isTrue(check("t3_thread_send", false, false, { kind: "normal_thread" }));
  assert.isFalse(check("t3_thread_send", false, false, { kind: "error" }));

  // outside_client sees all bot tools when botsEnabled=true (EnabledWhen gates thread-bound ones).
  assert.isTrue(check("bot_list", true, true, { kind: "outside_client" }));
  assert.isTrue(check("bot_dispatch_work", false, true, { kind: "outside_client" }));
  assert.isTrue(check("bot_import_inspect", true, true, { kind: "outside_client" }));
  assert.isTrue(check("bot_group_create", false, true, { kind: "outside_client" }));

  // normal_thread sees only the 4 entry bot tools plus non-bot tools.
  assert.isTrue(check("bot_list", true, true, { kind: "normal_thread" }));
  assert.isTrue(check("bot_get", true, true, { kind: "normal_thread" }));
  assert.isTrue(check("bot_create", false, true, { kind: "normal_thread" }));
  assert.isTrue(check("bot_send", false, true, { kind: "normal_thread" }));
  assert.isFalse(check("bot_dispatch_work", false, true, { kind: "normal_thread" }));
  assert.isFalse(check("bot_item_list", true, true, { kind: "normal_thread" }));
  assert.isFalse(check("bot_group_list", true, true, { kind: "normal_thread" }));
  assert.isFalse(check("bot_import_inspect", true, true, { kind: "normal_thread" }));
  assert.isTrue(check("t3_thread_send", false, true, { kind: "normal_thread" }));

  // Non-group bot home thread sees bot_dispatch_work, hides bot_create, human-only, and bot_group_* tools.
  const homeBot = {
    kind: "bot_thread" as const,
    association: { kind: "home" as const },
    policy: defaultPolicy,
  };
  assert.isTrue(check("bot_list", true, true, homeBot));
  assert.isTrue(check("bot_dispatch_work", false, true, homeBot));
  assert.isTrue(check("bot_memory_append", false, true, homeBot));
  assert.isTrue(check("bot_item_list", true, true, homeBot));
  assert.isFalse(check("bot_create", false, true, homeBot));
  assert.isFalse(check("bot_import_inspect", true, true, homeBot));
  assert.isFalse(check("bot_tool_policy_set", false, true, homeBot));
  assert.isFalse(check("bot_group_list", true, true, homeBot));
  assert.isFalse(check("bot_group_mention", false, true, homeBot));

  // Non-home bot threads (worker, scheduled, unknown kind) never see bot_dispatch_work.
  const workerBot = {
    kind: "bot_thread" as const,
    association: { kind: "worker" as const },
    policy: defaultPolicy,
  };
  const scheduledBot = {
    kind: "bot_thread" as const,
    association: { kind: "scheduled" as const },
    policy: defaultPolicy,
  };
  assert.isFalse(check("bot_dispatch_work", false, true, workerBot));
  assert.isFalse(check("bot_dispatch_work", false, true, scheduledBot));
  assert.isFalse(
    check("bot_dispatch_work", false, true, {
      kind: "bot_thread",
      association: {},
      policy: defaultPolicy,
    }),
  );

  // Group without room shows read/item group tools but hides bot_group_mention, bot_dispatch_work, and human-only tools.
  const groupOnlyBot = {
    kind: "bot_thread" as const,
    association: { kind: "scheduled" as const, groupId: "group-1" as never },
    policy: defaultPolicy,
  };
  assert.isTrue(check("bot_group_list", true, true, groupOnlyBot));
  assert.isFalse(check("bot_dispatch_work", false, true, groupOnlyBot));
  assert.isFalse(check("bot_group_mention", false, true, groupOnlyBot));
  assert.isFalse(check("bot_group_create", false, true, groupOnlyBot));

  // Group room thread shows bot_group_mention too, still subject to policy, and hides bot_dispatch_work.
  const groupRoomBot = {
    kind: "bot_thread" as const,
    association: {
      kind: "worker" as const,
      groupId: "group-1" as never,
      roomId: "room-1" as never,
    },
    policy: defaultPolicy,
  };
  assert.isTrue(check("bot_group_list", true, true, groupRoomBot));
  assert.isTrue(check("bot_group_mention", false, true, groupRoomBot));
  assert.isFalse(check("bot_dispatch_work", false, true, groupRoomBot));
  assert.isFalse(check("bot_group_create", false, true, groupRoomBot));

  // Tool policy overrides apply on top of bot thread visibility.
  const noThreadsPolicy = resolveEffectiveToolPolicy({
    mode: "override",
    deniedCapabilities: ["threads"],
  });
  assert.isFalse(check("bot_dispatch_work", false, true, { ...homeBot, policy: readOnlyPolicy }));
  assert.isFalse(check("bot_dispatch_work", false, true, { ...homeBot, policy: noThreadsPolicy }));
  assert.isFalse(
    check("bot_group_mention", false, true, { ...groupRoomBot, policy: readOnlyPolicy }),
  );
  assert.isTrue(check("bot_group_list", true, true, { ...groupRoomBot, policy: readOnlyPolicy }));
  assert.isFalse(
    check("bot_group_item_list", true, true, { ...groupRoomBot, policy: restrictedPolicy }),
  );
  assert.isTrue(check("bot_group_list", true, true, { ...groupRoomBot, policy: restrictedPolicy }));
  assert.isFalse(check("bot_item_list", true, true, { ...groupRoomBot, policy: restrictedPolicy }));
  assert.isTrue(check("t3_thread_list", true, true, { ...groupRoomBot, policy: restrictedPolicy }));
  assert.isFalse(
    check("t3_thread_send", false, true, { ...groupRoomBot, policy: restrictedPolicy }),
  );

  // error fails closed: hides all bot_* and non-bot writes, keeps non-bot reads.
  assert.isFalse(check("bot_list", true, true, { kind: "error" }));
  assert.isFalse(check("t3_thread_send", false, true, { kind: "error" }));
  assert.isTrue(check("t3_thread_list", true, true, { kind: "error" }));
});

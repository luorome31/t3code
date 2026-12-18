import { assert, it } from "@effect/vitest";
import type { BotToolPolicy } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import {
  botToolDeniedReason,
  botToolPolicyValidationMessage,
  defaultLookAroundConfig,
  defaultUpkeepConfig,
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

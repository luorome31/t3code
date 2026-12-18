import { assert, it } from "@effect/vitest";
import { BotId, ProjectId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import {
  decodeBotAvatarFlag,
  decodeBotSlugFlag,
  parseConflictStrategyFlag,
  parseFollowUpPolicyFlag,
  parseManagedProjectsFlag,
  resolveCliBotReference,
} from "./bot.ts";

const bots = [
  { id: BotId.make("bot-1"), name: "Code Reviewer", slug: "code-reviewer" },
  { id: BotId.make("bot-2"), name: "Helper", slug: "helper-ops" },
  { id: BotId.make("bot-3"), name: "Helper", slug: "helper-dev" },
] as const;

it.effect("resolveCliBotReference resolves by id, slug, or unique name and rejects ambiguity", () =>
  Effect.gen(function* () {
    assert.equal(yield* resolveCliBotReference(bots, "bot-1"), BotId.make("bot-1"));
    assert.equal(yield* resolveCliBotReference(bots, "helper-dev"), BotId.make("bot-3"));
    assert.equal(yield* resolveCliBotReference(bots, "code reviewer"), BotId.make("bot-1"));

    const ambiguous = yield* resolveCliBotReference(bots, "Helper").pipe(Effect.flip);
    assert.include(ambiguous.detail, "Multiple bots matched");
    assert.include(ambiguous.detail, "helper-ops");
    assert.include(ambiguous.detail, "helper-dev");

    const missing = yield* resolveCliBotReference(bots, "nonexistent").pipe(Effect.flip);
    assert.include(missing.detail, "was not found");
  }),
);

it.effect("parses follow-up, conflict-strategy, slug, and avatar CLI flags", () =>
  Effect.gen(function* () {
    assert.equal(yield* parseFollowUpPolicyFlag(undefined), undefined);
    assert.equal(yield* parseFollowUpPolicyFlag("queue"), "queue");
    assert.equal(yield* parseFollowUpPolicyFlag("steer"), "steer");
    assert.equal(yield* parseFollowUpPolicyFlag("inherit"), null);
    const badFollowUp = yield* parseFollowUpPolicyFlag("invalid").pipe(Effect.flip);
    assert.include(badFollowUp.detail, "queue, steer, or inherit");

    assert.equal(yield* parseConflictStrategyFlag(undefined), undefined);
    assert.equal(yield* parseConflictStrategyFlag("keep_local"), "keep_local");
    assert.equal(yield* parseConflictStrategyFlag("overwrite"), "overwrite");
    const badStrategy = yield* parseConflictStrategyFlag("merge").pipe(Effect.flip);
    assert.include(badStrategy.detail, "keep_local or overwrite");

    assert.equal(yield* decodeBotSlugFlag("my-bot-1"), "my-bot-1");
    const badSlug = yield* decodeBotSlugFlag("Bad Slug!").pipe(Effect.flip);
    assert.include(badSlug.detail, "not a valid bot slug");

    assert.equal(yield* decodeBotAvatarFlag("🧹"), "🧹");
    const badAvatar = yield* decodeBotAvatarFlag("javascript:alert(1)").pipe(Effect.flip);
    assert.include(badAvatar.detail, "not a valid bot avatar");

    assert.equal(yield* parseManagedProjectsFlag(undefined), undefined);
    assert.deepEqual(yield* parseManagedProjectsFlag("  "), []);
    assert.deepEqual(yield* parseManagedProjectsFlag("proj-a, proj-b, proj-a"), [
      ProjectId.make("proj-a"),
      ProjectId.make("proj-b"),
    ]);
  }),
);

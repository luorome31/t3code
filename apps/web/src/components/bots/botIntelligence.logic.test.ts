import {
  BOT_MEMORY_MAX_CHARS,
  BOT_SKILL_FILE_MAX_CHARS,
  BotId,
  BotSuggestionId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type BotLookAroundConfig,
  type BotSuggestion,
  type BotToolPolicy,
  type BotUpkeepConfig,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  botAutomationReasonCode,
  botLookAroundDraftChanged,
  botLookAroundDraftFromConfig,
  botLookAroundDraftIssue,
  botLookAroundDraftToSetInput,
  botMemoryProposalIssue,
  botSkillContentStats,
  botSkillDraftIssue,
  botSkillDraftToWriteInput,
  botSuggestionCanEdit,
  botSuggestionConvertDraftFromSuggestion,
  botSuggestionConvertInputFromDraft,
  botSuggestionConvertIssue,
  botSuggestionCreateInputFromDraft,
  botSuggestionDraftFromSuggestion,
  botSuggestionDraftIssue,
  botSuggestionUpdateInputFromDraft,
  botTemplateCreateInput,
  botToolPolicyDraftChanged,
  botToolPolicyDraftFromPolicy,
  botToolPolicyDraftIssue,
  botToolPolicyDraftToPolicy,
  botUpkeepDraftChanged,
  botUpkeepDraftFromConfig,
  botUpkeepDraftIssue,
  botUpkeepDraftToSetInput,
  emptyBotSuggestionDraft,
  filterBotSuggestionsForPanel,
  parseBotToolLines,
  toggleBotCapability,
  toggleBotLookAroundWeekday,
} from "./botIntelligence.logic";

const botId = BotId.make("bot-a");
const suggestionId = BotSuggestionId.make("suggestion-a");

const lookAround: BotLookAroundConfig = {
  enabled: true,
  cadence: { weekdays: [5, 1, 3], startHour: 8, endHour: 20, intervalHours: 4 },
};

const upkeep: BotUpkeepConfig = { enabled: true, frequency: "weekly", hour: 3, weekday: 5 };

const suggestion: BotSuggestion = {
  id: suggestionId,
  botId,
  title: "Review failing CI",
  summary: "Two checks failed on main.",
  evidence: [
    {
      kind: "thread",
      label: "CI thread",
      threadId: ThreadId.make("thread-1"),
      url: "https://example.com/run",
    },
  ],
  suggestedAction: "Open the failing checks",
  suggestedActionKind: "start_thread",
  status: "new",
  source: "look_around",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("look around drafts", () => {
  it("normalizes cadence and builds a set input", () => {
    const draft = botLookAroundDraftFromConfig(lookAround);
    expect(draft).toEqual({
      enabled: true,
      weekdays: [1, 3, 5],
      startHour: 8,
      endHour: 20,
      intervalHours: 4,
    });
    expect(botLookAroundDraftToSetInput(botId, draft)).toEqual({
      botId,
      enabled: true,
      cadence: { weekdays: [1, 3, 5], startHour: 8, endHour: 20, intervalHours: 4 },
    });
    expect(botLookAroundDraftChanged(draft, lookAround)).toBe(false);
    expect(botLookAroundDraftChanged({ ...draft, enabled: false }, lookAround)).toBe(true);
    expect(botLookAroundDraftChanged({ ...draft, weekdays: [1, 3] }, lookAround)).toBe(true);
  });

  it("rejects invalid cadences and toggles weekdays in order", () => {
    const draft = botLookAroundDraftFromConfig(lookAround);
    expect(botLookAroundDraftIssue({ ...draft, weekdays: [] })).toBe("no_weekdays");
    expect(botLookAroundDraftIssue({ ...draft, startHour: 20, endHour: 8 })).toBe(
      "end_before_start",
    );
    expect(botLookAroundDraftIssue({ ...draft, intervalHours: 0 })).toBe("invalid_interval");
    expect(botLookAroundDraftIssue({ ...draft, startHour: 24 })).toBe("invalid_hour");
    expect(botLookAroundDraftToSetInput(botId, { ...draft, weekdays: [] })).toBeNull();
    expect(toggleBotLookAroundWeekday([3, 1], 2)).toEqual([1, 2, 3]);
    expect(toggleBotLookAroundWeekday([1, 2, 3], 2)).toEqual([1, 3]);
  });
});

describe("upkeep drafts", () => {
  it("resolves the weekly weekday and builds a set input", () => {
    expect(botUpkeepDraftFromConfig({ enabled: true, frequency: "daily", hour: 3 })).toEqual({
      enabled: true,
      frequency: "daily",
      hour: 3,
      weekday: 1,
    });
    const draft = botUpkeepDraftFromConfig(upkeep);
    expect(draft).toEqual({ enabled: true, frequency: "weekly", hour: 3, weekday: 5 });
    expect(botUpkeepDraftToSetInput(botId, draft)).toEqual({
      botId,
      enabled: true,
      frequency: "weekly",
      hour: 3,
      weekday: 5,
    });
    expect(botUpkeepDraftChanged(draft, upkeep)).toBe(false);
    expect(botUpkeepDraftChanged({ ...draft, frequency: "off" }, upkeep)).toBe(true);
  });

  it("validates hour and weekday", () => {
    expect(botUpkeepDraftIssue({ enabled: true, frequency: "daily", hour: 24, weekday: 1 })).toBe(
      "invalid_hour",
    );
    expect(botUpkeepDraftIssue({ enabled: true, frequency: "weekly", hour: 3, weekday: 7 })).toBe(
      "invalid_weekday",
    );
    expect(
      botUpkeepDraftIssue({ enabled: true, frequency: "daily", hour: 3, weekday: 1 }),
    ).toBeNull();
  });
});

describe("suggestion helpers", () => {
  it("filters by status and keeps newest first", () => {
    const newerDismissed: BotSuggestion = {
      ...suggestion,
      id: BotSuggestionId.make("suggestion-b"),
      status: "dismissed",
      updatedAt: "2026-01-02T00:00:00.000Z",
    };
    expect(filterBotSuggestionsForPanel([suggestion, newerDismissed], "new")).toEqual([suggestion]);
    expect(filterBotSuggestionsForPanel([suggestion, newerDismissed], "dismissed")).toEqual([
      newerDismissed,
    ]);
    expect(
      filterBotSuggestionsForPanel([suggestion, newerDismissed], "all").map((s) => s.id),
    ).toEqual([newerDismissed.id, suggestion.id]);
    expect(botSuggestionCanEdit(suggestion)).toBe(true);
    expect(botSuggestionCanEdit(newerDismissed)).toBe(false);
  });

  it("round-trips drafts and validates required fields and evidence", () => {
    const draft = botSuggestionDraftFromSuggestion(suggestion);
    expect(draft).toMatchObject({
      title: "Review failing CI",
      summary: "Two checks failed on main.",
      suggestedAction: "Open the failing checks",
      suggestedActionKind: "start_thread",
    });
    expect(draft.evidence).toEqual([
      {
        rowId: "existing-0",
        kind: "thread",
        label: "CI thread",
        url: "https://example.com/run",
        threadId: ThreadId.make("thread-1"),
      },
    ]);
    expect(botSuggestionCreateInputFromDraft(botId, draft, "request-1")).toEqual({
      botId,
      title: "Review failing CI",
      summary: "Two checks failed on main.",
      suggestedAction: "Open the failing checks",
      suggestedActionKind: "start_thread",
      evidence: [
        {
          kind: "thread",
          label: "CI thread",
          url: "https://example.com/run",
          threadId: ThreadId.make("thread-1"),
        },
      ],
      clientRequestId: "request-1",
    });
    expect(botSuggestionUpdateInputFromDraft(suggestionId, draft)).toEqual({
      suggestionId,
      title: "Review failing CI",
      summary: "Two checks failed on main.",
      suggestedAction: "Open the failing checks",
      suggestedActionKind: "start_thread",
      evidence: [
        {
          kind: "thread",
          label: "CI thread",
          url: "https://example.com/run",
          threadId: ThreadId.make("thread-1"),
        },
      ],
    });
    expect(botSuggestionDraftIssue(emptyBotSuggestionDraft())).toBe("title_required");
    expect(botSuggestionDraftIssue({ ...draft, title: " " })).toBe("title_required");
    expect(botSuggestionDraftIssue({ ...draft, suggestedAction: "" })).toBe("action_required");
    expect(
      botSuggestionDraftIssue({
        ...draft,
        evidence: [{ rowId: "row-0", kind: "note", label: " ", url: "" }],
      }),
    ).toBe("evidence_label_required");
    expect(
      botSuggestionDraftIssue({
        ...draft,
        evidence: Array.from({ length: 21 }, (_, index) => ({
          rowId: `row-${index}`,
          kind: "note" as const,
          label: `note ${index}`,
          url: "",
        })),
      }),
    ).toBe("evidence_too_many");
    expect(botSuggestionDraftIssue({ ...draft, title: "😀".repeat(100) })).toBeNull();
    expect(botSuggestionDraftIssue({ ...draft, title: "😀".repeat(101) })).toBe("title_too_long");
    expect(botSuggestionDraftIssue({ ...draft, summary: "😀".repeat(4_000) })).toBeNull();
    expect(botSuggestionDraftIssue({ ...draft, summary: "😀".repeat(4_001) })).toBe(
      "summary_too_long",
    );
    expect(botSuggestionDraftIssue({ ...draft, suggestedAction: "😀".repeat(500) })).toBeNull();
    expect(botSuggestionDraftIssue({ ...draft, suggestedAction: "😀".repeat(501) })).toBe(
      "action_too_long",
    );
    expect(
      botSuggestionDraftIssue({
        ...draft,
        evidence: [{ rowId: "row-0", kind: "note", label: "😀".repeat(150), url: "" }],
      }),
    ).toBeNull();
    expect(
      botSuggestionDraftIssue({
        ...draft,
        evidence: [{ rowId: "row-0", kind: "note", label: "😀".repeat(151), url: "" }],
      }),
    ).toBe("evidence_label_too_long");
    expect(
      botSuggestionDraftIssue({
        ...draft,
        evidence: [{ rowId: "row-0", kind: "note", label: "note", url: "😀".repeat(1_000) }],
      }),
    ).toBeNull();
    expect(
      botSuggestionDraftIssue({
        ...draft,
        evidence: [{ rowId: "row-0", kind: "note", label: "note", url: "😀".repeat(1_001) }],
      }),
    ).toBe("evidence_url_too_long");
  });

  it("builds convert inputs for items and threads", () => {
    const itemDraft = botSuggestionConvertDraftFromSuggestion(suggestion, "item");
    expect(itemDraft).toEqual({
      target: "item",
      title: "Review failing CI",
      body: "Two checks failed on main.",
    });
    expect(botSuggestionConvertInputFromDraft(suggestionId, itemDraft, "convert-1")).toEqual({
      suggestionId,
      target: "item",
      title: "Review failing CI",
      body: "Two checks failed on main.",
      clientRequestId: "convert-1",
    });
    const threadDraft = botSuggestionConvertDraftFromSuggestion(suggestion, "thread");
    expect(botSuggestionConvertIssue(threadDraft)).toBeNull();
    expect(botSuggestionConvertInputFromDraft(suggestionId, threadDraft)).toEqual({
      suggestionId,
      target: "thread",
    });
    expect(botSuggestionConvertIssue({ ...itemDraft, title: " " })).toBe("title_required");
    expect(
      botSuggestionConvertIssue({
        ...itemDraft,
        body: "x".repeat(8_001),
      }),
    ).toBe("body_too_long");
  });
});

describe("tool policy drafts", () => {
  const policy: BotToolPolicy = {
    mode: "override",
    readOnly: true,
    allowedCapabilities: ["items", "messaging"],
    deniedCapabilities: ["look_around"],
    allowedTools: ["read_file"],
    allowedMcpServers: ["github"],
  };

  it("round-trips drafts and normalizes capability order and line lists", () => {
    const draft = botToolPolicyDraftFromPolicy(policy);
    expect(draft.allowedCapabilities).toEqual(["items", "messaging"]);
    expect(botToolPolicyDraftChanged(draft, policy)).toBe(false);
    expect(botToolPolicyDraftToPolicy(draft)).toEqual({
      mode: "override",
      readOnly: true,
      allowedCapabilities: ["items", "messaging"],
      deniedCapabilities: ["look_around"],
      allowedTools: ["read_file"],
      allowedMcpServers: ["github"],
    });
    expect(
      botToolPolicyDraftToPolicy({
        ...draft,
        allowedCapabilitiesMode: "all",
        deniedCapabilities: [],
        allowedTools: " read_file \n\n read_file \n",
        allowedMcpServers: " ",
      }),
    ).toEqual({
      mode: "override",
      readOnly: true,
      allowedTools: ["read_file"],
    });
    expect(botToolPolicyDraftChanged({ ...draft, readOnly: false }, policy)).toBe(true);
  });

  it("validates capability conflicts, override allow lists, and list limits", () => {
    const draft = botToolPolicyDraftFromPolicy(policy);
    expect(
      botToolPolicyDraftIssue({
        ...draft,
        allowedCapabilities: ["items"],
        deniedCapabilities: ["items"],
      }),
    ).toBe("capability_conflict");
    expect(
      botToolPolicyDraftIssue({
        ...draft,
        allowedCapabilities: [],
        deniedCapabilities: [],
      }),
    ).toBe("override_requires_capability");
    expect(
      botToolPolicyDraftIssue({
        ...draft,
        mode: "inherit",
        allowedCapabilities: [],
        deniedCapabilities: [],
      }),
    ).toBeNull();
    expect(
      botToolPolicyDraftIssue({
        ...draft,
        deniedCapabilities: [],
        allowedTools: `${"a".repeat(101)}`,
      }),
    ).toBe("tool_name_too_long");
    expect(parseBotToolLines(" a \n\n b \n a ", 200)).toEqual({
      values: ["a", "b"],
      issue: null,
    });
    expect(
      parseBotToolLines(Array.from({ length: 201 }, (_, i) => `tool-${i}`).join("\n"), 200).issue,
    ).toBe("too_many");
    expect(parseBotToolLines("😀".repeat(50), 200)).toEqual({
      values: ["😀".repeat(50)],
      issue: null,
    });
    expect(parseBotToolLines("😀".repeat(51), 200).issue).toBe("too_long");
    expect(toggleBotCapability(["messaging", "items"], "skills")).toEqual([
      "skills",
      "items",
      "messaging",
    ]);
  });
});

describe("skill drafts", () => {
  it("validates skill names and content limits", () => {
    expect(botSkillDraftIssue({ name: "review", content: "# Review" })).toBeNull();
    expect(botSkillDraftIssue({ name: "", content: "" })).toBe("name_required");
    expect(botSkillDraftIssue({ name: "../escape", content: "" })).toBe("name_invalid");
    expect(botSkillDraftIssue({ name: "-leading", content: "" })).toBe("name_invalid");
    expect(botSkillDraftIssue({ name: "a".repeat(65), content: "" })).toBe("name_too_long");
    expect(botSkillDraftIssue({ name: "review", content: "# Review" }, ["review"])).toBe(
      "name_exists",
    );
    expect(botSkillDraftIssue({ name: " review ", content: "# Review" }, ["review"])).toBe(
      "name_exists",
    );
    expect(botSkillDraftIssue({ name: "review", content: "# Review" }, ["other"])).toBeNull();
    expect(
      botSkillDraftToWriteInput(botId, { name: "review", content: "# Review" }, ["review"]),
    ).toBeNull();
    expect(botSkillDraftIssue({ name: "review", content: "bad\u0000" })).toBe("content_has_nul");
    expect(
      botSkillDraftIssue({ name: "review", content: "a".repeat(BOT_SKILL_FILE_MAX_CHARS + 1) }),
    ).toBe("content_too_long");
    expect(
      botSkillDraftIssue({
        name: "review",
        content: "😀".repeat(BOT_SKILL_FILE_MAX_CHARS / 2 + 1),
      }),
    ).toBe("content_too_long");
    expect(
      botSkillDraftIssue({ name: "review", content: "€".repeat(BOT_SKILL_FILE_MAX_CHARS) }),
    ).toBe("content_too_large");
    expect(botSkillDraftToWriteInput(botId, { name: " review ", content: "# Review" })).toEqual({
      botId,
      name: "review",
      content: "# Review",
    });
    expect(botSkillContentStats("a😀")).toEqual({ chars: 3, bytes: 5 });
  });
});

describe("template and automation helpers", () => {
  it("builds template create inputs", () => {
    const model = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };
    expect(
      botTemplateCreateInput(
        { templateId: "code-reviewer", name: " My Reviewer ", projectId: "project-1" },
        model,
        "request-1",
      ),
    ).toEqual({
      templateId: "code-reviewer",
      name: "My Reviewer",
      homeProjectId: ProjectId.make("project-1"),
      modelSelection: model,
      clientRequestId: "request-1",
    });
    expect(
      botTemplateCreateInput(
        { templateId: "code-reviewer", name: " ", projectId: "project-1" },
        model,
      ),
    ).toEqual({
      templateId: "code-reviewer",
      homeProjectId: ProjectId.make("project-1"),
      modelSelection: model,
    });
    expect(
      botTemplateCreateInput({ templateId: "", name: "", projectId: "project-1" }, model),
    ).toBeNull();
    expect(
      botTemplateCreateInput({ templateId: "code-reviewer", name: "", projectId: "" }, model),
    ).toBeNull();
    expect(
      botTemplateCreateInput(
        { templateId: "code-reviewer", name: "", projectId: "project-1" },
        null,
      ),
    ).toBeNull();
    expect(
      botTemplateCreateInput(
        { templateId: "code-reviewer", name: "a".repeat(101), projectId: "project-1" },
        model,
      ),
    ).toBeNull();
    expect(
      botTemplateCreateInput(
        { templateId: "code-reviewer", name: "😀".repeat(50), projectId: "project-1" },
        model,
      ),
    ).not.toBeNull();
    expect(
      botTemplateCreateInput(
        { templateId: "code-reviewer", name: "😀".repeat(51), projectId: "project-1" },
        model,
      ),
    ).toBeNull();
  });

  it("validates memory proposals and recognizes automation reasons", () => {
    expect(botMemoryProposalIssue("Updated memory")).toBeNull();
    expect(botMemoryProposalIssue("  ")).toBe("empty");
    expect(botMemoryProposalIssue("bad\u0000")).toBe("has_nul");
    expect(botMemoryProposalIssue("😀".repeat(64_000))).toBeNull();
    expect(botMemoryProposalIssue("a".repeat(BOT_MEMORY_MAX_CHARS + 1))).toBe("too_long");
    expect(botAutomationReasonCode("busy")).toBe("busy");
    expect(botAutomationReasonCode("proposal_required")).toBe("proposal_required");
    expect(botAutomationReasonCode("something else")).toBeNull();
    expect(botAutomationReasonCode(undefined)).toBeNull();
  });
});

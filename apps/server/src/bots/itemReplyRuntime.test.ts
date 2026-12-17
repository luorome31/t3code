import { describe, expect, it } from "@effect/vitest";
import type { ProviderApprovalDecision } from "@t3tools/contracts";

import {
  answerablePendingRuntimeRequests,
  mapItemReplyToRuntimeResponse,
  unownedAnswerablePendingRuntimeRequest,
  type PendingItemRuntimeRequest,
} from "./itemReplyRuntime.ts";

const createdAt = { epochMillis: 0 } as never;

function pendingApproval(input?: {
  readonly supportsFeedback?: boolean;
  readonly options?: ReadonlyArray<{
    readonly label: string;
    readonly decision: ProviderApprovalDecision;
  }>;
}): PendingItemRuntimeRequest {
  return {
    request: {
      id: "request-1",
      nodeId: "node-1",
      providerTurnId: null,
      nativeRequestRef: null,
      kind: "command",
      status: "pending",
      responseCapability: {
        type: "live",
        providerSessionId: "session-1",
        supportsFeedback: input?.supportsFeedback ?? false,
      },
      createdAt,
    },
    approvalItem: {
      type: "approval_request",
      requestKind: "command",
      requestId: "request-1",
      options: input?.options ?? [
        { decision: "accept", label: "Allow" },
        { decision: "decline", label: "Deny" },
      ],
    },
  } as never;
}

describe("mapItemReplyToRuntimeResponse approval parsing", () => {
  it.each([
    ["Allow", "accept"],
    ["Approve", "accept"],
    ["Always allow", "acceptAlways"],
    ["Approve for this session", "acceptForSession"],
    ["Not approved", "decline"],
    ["Do not allow", "decline"],
    ["Unapproved", "decline"],
    ["Don't run it", "decline"],
    ["No", "decline"],
  ] as const)("maps %j to %s", (text, decision) => {
    expect(mapItemReplyToRuntimeResponse(pendingApproval(), text)).toEqual({
      kind: "approval",
      decision,
    });
  });

  it.each(["Can you run a dry run first?", "Approve?", "Do you allow this?"])(
    "does not approve questions: %s",
    (text) => {
      expect(
        mapItemReplyToRuntimeResponse(pendingApproval({ supportsFeedback: true }), text),
      ).toBeNull();
    },
  );

  it.each([
    ["I cannot approve this", "decline"],
    ["Please do not ship it", "decline"],
  ] as const)("rejects negative intent phrase %j as %s", (text, decision) => {
    const pending = pendingApproval({
      options: [{ decision: "accept", label: "Ship it" }],
    });
    expect(mapItemReplyToRuntimeResponse(pending, text)).toEqual({
      kind: "approval",
      decision,
    });
  });

  it.each(["Approve if tests pass", "Yes, not always", "Approve? I am unsure."])(
    "does not authorize ambiguous wording: %s",
    (text) => {
      expect(
        mapItemReplyToRuntimeResponse(pendingApproval({ supportsFeedback: true }), text),
      ).toBeNull();
    },
  );

  it("does not accept an option label inside a negated reply", () => {
    const pending = pendingApproval({
      options: [{ decision: "accept", label: "Ship it" }],
    });
    expect(mapItemReplyToRuntimeResponse(pending, "Do not ship it")).toEqual({
      kind: "approval",
      decision: "decline",
    });
    expect(mapItemReplyToRuntimeResponse(pending, "Please ship it")).toEqual({
      kind: "approval",
      decision: "accept",
    });
  });

  it("uses custom feedback only for statements it cannot classify", () => {
    expect(
      mapItemReplyToRuntimeResponse(
        pendingApproval({ supportsFeedback: true }),
        "Use a safer command",
      ),
    ).toEqual({ kind: "approval", decision: "decline", feedback: "Use a safer command" });
    expect(mapItemReplyToRuntimeResponse(pendingApproval(), "Use a safer command")).toBeNull();
  });
});

function pendingUserInput(questions: ReadonlyArray<unknown>): PendingItemRuntimeRequest {
  return {
    request: {
      id: "request-input",
      nodeId: "node-input",
      providerTurnId: null,
      nativeRequestRef: null,
      kind: "user_input",
      status: "pending",
      responseCapability: { type: "live", providerSessionId: "session-input" },
      createdAt,
    },
    userInputItem: {
      type: "user_input_request",
      requestId: "request-input",
      questions,
    },
  } as never;
}

describe("mapItemReplyToRuntimeResponse user input parsing", () => {
  const twoQuestions = pendingUserInput([
    {
      id: "first",
      header: "First",
      question: "Run the first step?",
      options: [{ label: "Yes" }, { label: "No" }],
    },
    {
      id: "second",
      header: "Second",
      question: "Run the second step?",
      options: [{ label: "Yes" }, { label: "No" }],
    },
  ]);

  it("rejects ambiguous free-form answers for multiple questions", () => {
    expect(
      mapItemReplyToRuntimeResponse(twoQuestions, "Yes to the first, no to the second"),
    ).toBeNull();
  });

  it("accepts explicit line-structured or JSON answers for multiple questions", () => {
    expect(mapItemReplyToRuntimeResponse(twoQuestions, "Yes\nNo")).toEqual({
      kind: "user_input",
      answers: { first: "Yes", second: "No" },
    });
    expect(
      mapItemReplyToRuntimeResponse(twoQuestions, JSON.stringify({ first: "yes", second: "No" })),
    ).toEqual({
      kind: "user_input",
      answers: { first: "Yes", second: "No" },
    });
  });
});

describe("runtime request ownership helpers", () => {
  it("excludes requests already claimed by another item", () => {
    const projection = {
      runtimeRequests: [
        { id: "request-1", kind: "command", status: "pending", createdAt },
        { id: "request-2", kind: "command", status: "pending", createdAt },
      ],
      turnItems: [
        {
          type: "approval_request",
          requestKind: "command",
          requestId: "request-1",
          options: [],
        },
        {
          type: "approval_request",
          requestKind: "command",
          requestId: "request-2",
          options: [],
        },
      ],
    } as never;
    expect(answerablePendingRuntimeRequests(projection).map((entry) => entry.request.id)).toEqual([
      "request-1",
      "request-2",
    ]);
    expect(
      unownedAnswerablePendingRuntimeRequest(projection, new Set(["request-1"]))?.request.id,
    ).toBe("request-2");
    expect(
      unownedAnswerablePendingRuntimeRequest(projection, new Set(["request-1", "request-2"])),
    ).toBeNull();
  });
});

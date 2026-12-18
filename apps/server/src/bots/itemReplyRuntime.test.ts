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
    ["Yes", "accept"],
    ["OK", "accept"],
    ["Okay", "accept"],
    ["Sure", "accept"],
    ["同意", "accept"],
    ["允许", "accept"],
    ["批准", "accept"],
    ["好的", "accept"],
    ["可以", "accept"],
    ["Always allow", "acceptAlways"],
    ["总是允许", "acceptAlways"],
    ["Approve for this session", "acceptForSession"],
    ["本次会话允许", "acceptForSession"],
    ["Cancel", "cancel"],
    ["取消", "cancel"],
    ["Not approved", "decline"],
    ["Do not allow", "decline"],
    ["Unapproved", "decline"],
    ["Don't run it", "decline"],
    ["No", "decline"],
    ["拒绝", "decline"],
    ["不同意", "decline"],
    ["不允许", "decline"],
  ] as const)("maps %j to %s even when supportsFeedback is enabled", (text, decision) => {
    expect(
      mapItemReplyToRuntimeResponse(pendingApproval({ supportsFeedback: true }), text),
    ).toEqual({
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

  it("never auto-approves or auto-declines unknown or ambiguous text", () => {
    for (const text of [
      "Use a safer command",
      "This is not urgent, tell me more",
      "先看看测试结果",
      "如果测试通过就同意",
      "同意吗？",
      "Let me think about it",
    ]) {
      expect(
        mapItemReplyToRuntimeResponse(pendingApproval({ supportsFeedback: true }), text),
      ).toBeNull();
      expect(mapItemReplyToRuntimeResponse(pendingApproval(), text)).toBeNull();
    }
  });

  it("supports native structured approval decisions and optional decline feedback", () => {
    expect(
      mapItemReplyToRuntimeResponse(pendingApproval({ supportsFeedback: true }), {
        decision: "acceptForSession",
      }),
    ).toEqual({ kind: "approval", decision: "acceptForSession" });
    expect(
      mapItemReplyToRuntimeResponse(pendingApproval({ supportsFeedback: true }), {
        decision: "decline",
        text: "Use a safer command",
      }),
    ).toEqual({ kind: "approval", decision: "decline", feedback: "Use a safer command" });
    expect(
      mapItemReplyToRuntimeResponse(pendingApproval({ supportsFeedback: false }), {
        decision: "decline",
        text: "Use a safer command",
      }),
    ).toEqual({ kind: "approval", decision: "decline" });
    expect(
      mapItemReplyToRuntimeResponse(pendingApproval({ supportsFeedback: true }), {
        answers: { q: "yes" },
      }),
    ).toBeNull();
  });

  it("refuses answering not_resumable stale runtime requests", () => {
    const stale = {
      ...pendingApproval(),
      request: {
        ...pendingApproval().request,
        responseCapability: { type: "not_resumable", reason: "Server restarted" },
      },
    } as never;
    expect(mapItemReplyToRuntimeResponse(stale, { decision: "accept" })).toBeNull();
    expect(mapItemReplyToRuntimeResponse(stale, "Yes")).toBeNull();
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

  it("accepts explicit line-structured, JSON, or native structured answers for multiple questions", () => {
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
    expect(
      mapItemReplyToRuntimeResponse(twoQuestions, {
        answers: { first: "yes", second: "No" },
      }),
    ).toEqual({
      kind: "user_input",
      answers: { first: "Yes", second: "No" },
    });
    expect(
      mapItemReplyToRuntimeResponse(twoQuestions, {
        decision: "accept",
      }),
    ).toBeNull();
    expect(
      mapItemReplyToRuntimeResponse(twoQuestions, {
        answers: { first: "Yes" },
      }),
    ).toBeNull();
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

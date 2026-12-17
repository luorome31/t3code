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

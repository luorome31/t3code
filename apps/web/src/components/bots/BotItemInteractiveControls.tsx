import {
  botItemCanResume,
  botItemHasLiveRuntimeRequest,
  botItemHasStaleRuntimeRequest,
  botItemIsTerminal,
} from "@t3tools/client-runtime/bots";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  BotGroupItem,
  BotItem,
  EnvironmentId,
  ProviderApprovalDecision,
  ProviderUserInputAnswers,
  ThreadId,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { AlertTriangleIcon, ExternalLinkIcon, PlayIcon, SendIcon } from "lucide-react";
import { useState } from "react";
import { buildThreadRouteParams } from "../../threadRoutes";
import { Button } from "../ui/button";
import { Input } from "../ui/input";

type InteractiveBotItem = Pick<
  BotItem | BotGroupItem,
  | "id"
  | "status"
  | "suggestedReplies"
  | "runtimeRequestId"
  | "requestKind"
  | "requestState"
  | "requestPrompt"
  | "approvalOptions"
  | "approvalSupportsFeedback"
  | "userInputQuestions"
>;

export function BotItemInteractiveControls({
  environmentId,
  item,
  targetThreadId,
  canOperate,
  busy,
  onTextReply,
  onApprovalReply,
  onUserInputReply,
  onResume,
}: {
  readonly environmentId: EnvironmentId;
  readonly item: InteractiveBotItem;
  readonly targetThreadId: ThreadId | null;
  readonly canOperate: boolean;
  readonly busy: boolean;
  readonly onTextReply: (text: string) => void;
  readonly onApprovalReply: (decision: ProviderApprovalDecision, text?: string) => void;
  readonly onUserInputReply: (answers: ProviderUserInputAnswers) => void;
  readonly onResume: (text?: string) => void;
}) {
  const gt = useGT();
  const [replyText, setReplyText] = useState("");
  const [declineFeedback, setDeclineFeedback] = useState("");
  const [answersById, setAnswersById] = useState<Record<string, string | ReadonlyArray<string>>>(
    () => {
      const initial: Record<string, string | ReadonlyArray<string>> = {};
      for (const question of item.userInputQuestions ?? []) {
        if (question.initialAnswer !== undefined) {
          initial[question.id] = question.multiSelect
            ? [question.initialAnswer]
            : question.initialAnswer;
        }
      }
      return initial;
    },
  );

  if (botItemIsTerminal(item)) return null;

  const isLiveRequest = botItemHasLiveRuntimeRequest(item);
  const isStaleRequest = botItemHasStaleRuntimeRequest(item);
  const canResume = botItemCanResume(item);
  const disabled = !canOperate || busy;

  if (isLiveRequest) {
    const approvalOptions = item.approvalOptions ?? [];
    const userInputQuestions = item.userInputQuestions ?? [];
    return (
      <div className="space-y-2 rounded-md border border-border/70 bg-muted/30 p-2.5">
        {item.requestPrompt ? (
          <p className="whitespace-pre-wrap text-xs text-foreground">{item.requestPrompt}</p>
        ) : null}
        {item.requestKind === "approval" && approvalOptions.length > 0 ? (
          <div className="space-y-2">
            {item.approvalSupportsFeedback ? (
              <Input
                size="sm"
                disabled={disabled}
                value={declineFeedback}
                placeholder={gt("Optional feedback if declining…")}
                aria-label={gt("Decline feedback")}
                onChange={(event) => setDeclineFeedback(event.target.value)}
              />
            ) : null}
            <div className="flex flex-wrap gap-1.5">
              {approvalOptions.map((option) => {
                const isNegative = option.decision === "decline" || option.decision === "cancel";
                return (
                  <Button
                    key={`${option.decision}:${option.label}`}
                    size="xs"
                    variant={isNegative ? "outline" : "default"}
                    disabled={disabled}
                    onClick={() => {
                      const feedback = option.decision === "decline" ? declineFeedback.trim() : "";
                      onApprovalReply(option.decision, feedback.length > 0 ? feedback : undefined);
                    }}
                  >
                    {option.label}
                  </Button>
                );
              })}
            </div>
            {approvalOptions.some((option) => option.warning) ? (
              <div className="space-y-0.5">
                {approvalOptions
                  .filter((option) => option.warning)
                  .map((option) => (
                    <p
                      key={`${option.decision}:warning`}
                      className="text-2xs text-muted-foreground"
                    >
                      {option.label}: {option.warning}
                    </p>
                  ))}
              </div>
            ) : null}
          </div>
        ) : item.requestKind === "user_input" && userInputQuestions.length > 0 ? (
          <div className="space-y-2.5">
            {userInputQuestions.map((question) => {
              const current = answersById[question.id];
              const selectedList = Array.isArray(current)
                ? current
                : typeof current === "string" && current.length > 0
                  ? [current]
                  : [];
              const textValue = typeof current === "string" ? current : "";
              const allowCustom =
                question.options.length === 0 || question.allowCustomAnswer !== false;
              return (
                <div key={question.id} className="space-y-1.5">
                  <p className="text-xs font-medium text-foreground">{question.header}</p>
                  <p className="text-xs text-muted-foreground">{question.question}</p>
                  {question.options.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {question.options.map((option) => {
                        const value = option.value ?? option.label;
                        const selected = selectedList.includes(value);
                        return (
                          <Button
                            key={`${question.id}:${value}`}
                            size="xs"
                            variant={selected ? "default" : "outline"}
                            disabled={disabled}
                            onClick={() => {
                              setAnswersById((prev) => {
                                if (question.multiSelect) {
                                  const existing = Array.isArray(prev[question.id])
                                    ? (prev[question.id] as ReadonlyArray<string>)
                                    : [];
                                  const next = existing.includes(value)
                                    ? existing.filter((entry) => entry !== value)
                                    : [...existing, value];
                                  return { ...prev, [question.id]: next };
                                }
                                return { ...prev, [question.id]: value };
                              });
                            }}
                          >
                            {option.label}
                          </Button>
                        );
                      })}
                    </div>
                  ) : null}
                  {allowCustom && !question.multiSelect ? (
                    <Input
                      size="sm"
                      disabled={disabled}
                      value={textValue}
                      placeholder={gt("Type an answer…")}
                      aria-label={question.header}
                      onChange={(event) => {
                        const nextValue = event.target.value;
                        setAnswersById((prev) => ({ ...prev, [question.id]: nextValue }));
                      }}
                    />
                  ) : null}
                </div>
              );
            })}
            <Button
              size="xs"
              disabled={
                disabled ||
                userInputQuestions.some((question) => {
                  if (question.required === false) return false;
                  const value = answersById[question.id];
                  if (Array.isArray(value)) return value.length === 0;
                  return typeof value !== "string" || value.trim().length === 0;
                })
              }
              onClick={() => {
                const normalized: Record<string, unknown> = {};
                for (const question of userInputQuestions) {
                  const value = answersById[question.id];
                  if (Array.isArray(value)) {
                    if (value.length > 0) normalized[question.id] = value;
                  } else if (typeof value === "string" && value.trim().length > 0) {
                    normalized[question.id] = value.trim();
                  }
                }
                onUserInputReply(normalized);
              }}
            >
              <SendIcon />
              <T>Submit answers</T>
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              <T>Waiting for your response in the active thread.</T>
            </p>
            {targetThreadId ? (
              <Button
                size="xs"
                variant="outline"
                render={
                  <Link
                    to="/$environmentId/$threadId"
                    params={buildThreadRouteParams(scopeThreadRef(environmentId, targetThreadId))}
                  />
                }
              >
                <ExternalLinkIcon />
                <T>View thread</T>
              </Button>
            ) : null}
          </div>
        )}
      </div>
    );
  }

  if (isStaleRequest) {
    return (
      <div className="space-y-2 rounded-md border border-border/70 bg-muted/30 p-2.5" role="status">
        <div className="flex items-start gap-1.5 text-xs text-foreground">
          <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0 text-warning" />
          <span>
            <T>
              The original approval or input request is no longer active. View the thread or resume
              this item to continue.
            </T>
          </span>
        </div>
        {item.requestPrompt ? (
          <p className="whitespace-pre-wrap text-xs text-muted-foreground">{item.requestPrompt}</p>
        ) : null}
        <div className="flex flex-wrap items-center gap-1.5">
          {targetThreadId ? (
            <Button
              size="xs"
              variant="outline"
              render={
                <Link
                  to="/$environmentId/$threadId"
                  params={buildThreadRouteParams(scopeThreadRef(environmentId, targetThreadId))}
                />
              }
            >
              <ExternalLinkIcon />
              <T>View thread</T>
            </Button>
          ) : null}
          {canResume ? (
            <Button
              size="xs"
              variant="default"
              disabled={disabled}
              onClick={() => {
                const note = replyText.trim();
                onResume(note.length > 0 ? note : undefined);
                setReplyText("");
              }}
            >
              <PlayIcon />
              <T>Resume</T>
            </Button>
          ) : null}
        </div>
        {canResume ? (
          <div className="flex items-center gap-1.5">
            <div className="min-w-0 flex-1">
              <Input
                size="sm"
                disabled={disabled}
                value={replyText}
                placeholder={gt("Optional note or reply…")}
                aria-label={gt("Reply to item")}
                onChange={(event) => setReplyText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey && replyText.trim().length > 0) {
                    event.preventDefault();
                    onTextReply(replyText);
                    setReplyText("");
                  }
                }}
              />
            </div>
            <Button
              size="xs"
              variant="outline"
              disabled={disabled || replyText.trim().length === 0}
              onClick={() => {
                onTextReply(replyText);
                setReplyText("");
              }}
            >
              <SendIcon />
              <T>Reply</T>
            </Button>
          </div>
        ) : null}
      </div>
    );
  }

  const isWaiting = item.status === "waiting" || item.status === "needs_you";
  if (!isWaiting) return null;

  return (
    <div className="space-y-2">
      {item.suggestedReplies.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {item.suggestedReplies.map((reply) => (
            <Button
              key={reply}
              size="xs"
              variant="outline"
              disabled={disabled}
              onClick={() => onTextReply(reply)}
            >
              {reply}
            </Button>
          ))}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="min-w-0 flex-1">
          <Input
            size="sm"
            disabled={disabled}
            value={replyText}
            placeholder={gt("Write a reply…")}
            aria-label={gt("Reply to item")}
            onChange={(event) => setReplyText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && replyText.trim().length > 0) {
                event.preventDefault();
                onTextReply(replyText);
                setReplyText("");
              }
            }}
          />
        </div>
        <Button
          size="xs"
          variant="outline"
          disabled={disabled || replyText.trim().length === 0}
          onClick={() => {
            onTextReply(replyText);
            setReplyText("");
          }}
        >
          <SendIcon />
          <T>Reply</T>
        </Button>
        {canResume ? (
          <Button
            size="xs"
            variant="outline"
            disabled={disabled}
            onClick={() => {
              const note = replyText.trim();
              onResume(note.length > 0 ? note : undefined);
              setReplyText("");
            }}
          >
            <PlayIcon />
            <T>Resume</T>
          </Button>
        ) : null}
      </div>
    </div>
  );
}

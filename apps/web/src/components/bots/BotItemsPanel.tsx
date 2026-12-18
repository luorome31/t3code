import {
  botItemHasLiveRuntimeRequest,
  botItemStatusTransitions,
} from "@t3tools/client-runtime/bots";
import {
  BOT_ITEM_SUGGESTED_REPLIES_MAX,
  type Bot,
  type BotId,
  type BotItem,
  type BotItemAssignee,
  type BotItemStatus,
  type BotItemUpsertInput,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { useRef, useState } from "react";

import { randomUUID } from "../../lib/utils";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import {
  BOT_ITEM_ASSIGNEE_LABELS as ASSIGNEE_LABELS,
  BOT_ITEM_STATUS_LABELS as STATUS_LABELS,
} from "./botPanelLabels";

const STATUS_OPTIONS: ReadonlyArray<BotItemStatus> = [
  "open",
  "in_progress",
  "waiting",
  "needs_you",
  "done",
  "closed",
];

const isWaitingStatus = (status: BotItemStatus) => status === "waiting" || status === "needs_you";

export function BotItemDialog({
  botId,
  item,
  busy,
  onClose,
  onSave,
}: {
  readonly botId: Bot["id"];
  readonly item: BotItem | null;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onSave: (input: BotItemUpsertInput) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [title, setTitle] = useState(item?.title ?? "");
  const [body, setBody] = useState(item?.body ?? "");
  const [status, setStatus] = useState<BotItemStatus>(item?.status ?? "open");
  const [waitingReason, setWaitingReason] = useState(item?.waitingReason ?? "");
  const [replies, setReplies] = useState((item?.suggestedReplies ?? []).join("\n"));
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef<string | null>(null);
  const waiting = isWaitingStatus(status);
  const liveRequest = item !== null && botItemHasLiveRuntimeRequest(item);
  const statusOptions =
    item === null
      ? STATUS_OPTIONS
      : STATUS_OPTIONS.filter((option) => {
          if (liveRequest && (option === "in_progress" || option === "open")) return false;
          return option === status || botItemStatusTransitions(item.status).includes(option);
        });

  const submit = () => {
    const trimmedTitle = title.trim();
    if (trimmedTitle.length === 0) {
      setError(gt("Add a title."));
      return;
    }
    if (waiting && waitingReason.trim().length === 0) {
      setError(gt("Explain what this item is waiting for."));
      return;
    }
    const suggestedReplies = waiting
      ? replies
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => line.length > 0)
      : [];
    if (suggestedReplies.length > BOT_ITEM_SUGGESTED_REPLIES_MAX) {
      setError(
        gt("Add at most {count} suggested replies.", {
          count: BOT_ITEM_SUGGESTED_REPLIES_MAX,
        }),
      );
      return;
    }
    setError(null);
    if (requestIdRef.current === null) {
      requestIdRef.current = randomUUID();
    }
    onSave({
      botId,
      ...(item === null ? {} : { id: item.id }),
      title: trimmedTitle,
      body,
      status,
      ...(item?.sourceThreadId === undefined ? {} : { sourceThreadId: item.sourceThreadId }),
      ...(waiting ? { waitingReason: waitingReason.trim(), suggestedReplies } : {}),
      clientRequestId: requestIdRef.current,
    });
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{item === null ? gt("New item") : gt("Edit item")}</DialogTitle>
          <DialogDescription>
            <T>Items track bot work and handoffs. Conversations stay in threads.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <fieldset disabled={busy} className="min-w-0 space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="bot-item-title">
                <T>Title</T>
              </Label>
              <Input
                id="bot-item-title"
                value={title}
                placeholder={gt("e.g. Review failing CI")}
                onChange={(event) => {
                  requestIdRef.current = null;
                  setTitle(event.target.value);
                }}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bot-item-body">
                <T>Notes</T>
              </Label>
              <Textarea
                id="bot-item-body"
                rows={3}
                value={body}
                onChange={(event) => {
                  requestIdRef.current = null;
                  setBody(event.target.value);
                }}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bot-item-status">
                <T>Status</T>
              </Label>
              <Select value={status} onValueChange={(value) => setStatus(value as BotItemStatus)}>
                <SelectTrigger size="sm" id="bot-item-status">
                  <SelectValue>{messages(STATUS_LABELS[status])}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {statusOptions.map((option) => (
                    <SelectItem key={option} value={option}>
                      {messages(STATUS_LABELS[option])}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
            {waiting ? (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="bot-item-waiting-reason">
                    <T>Waiting reason</T>
                  </Label>
                  <Input
                    id="bot-item-waiting-reason"
                    value={waitingReason}
                    placeholder={gt("What is blocking this item?")}
                    onChange={(event) => {
                      requestIdRef.current = null;
                      setWaitingReason(event.target.value);
                    }}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="bot-item-suggested-replies">
                    <T>Suggested replies</T>
                  </Label>
                  <Textarea
                    id="bot-item-suggested-replies"
                    rows={2}
                    value={replies}
                    placeholder={gt("One reply per line")}
                    onChange={(event) => {
                      requestIdRef.current = null;
                      setReplies(event.target.value);
                    }}
                  />
                </div>
              </>
            ) : null}
            {error ? (
              <p className="text-sm text-destructive" role="alert">
                {error}
              </p>
            ) : null}
          </fieldset>
        </DialogPanel>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" size="sm" disabled={busy} />}>
            <T>Cancel</T>
          </DialogClose>
          <Button size="sm" disabled={busy} onClick={submit}>
            {item === null ? gt("Create item") : gt("Save item")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

export function BotItemHandoffDialog({
  item,
  to,
  targetBots,
  busy,
  onClose,
  onConfirm,
}: {
  readonly item: BotItem;
  readonly to: BotItemAssignee;
  readonly targetBots: ReadonlyArray<Bot>;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onConfirm: (note: string, targetBotId?: BotId) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [note, setNote] = useState("");
  const currentBotValue = "__current_bot__";
  const allowCurrentBot = item.assignee !== "bot";
  const [selectedBot, setSelectedBot] = useState<string>(() =>
    allowCurrentBot ? currentBotValue : (targetBots[0]?.id ?? currentBotValue),
  );
  const resolvedTargetBotId =
    to === "bot" && selectedBot !== currentBotValue ? (selectedBot as BotId) : undefined;
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {to === "user" ? gt("Hand off to user") : gt("Hand off to bot")}
          </DialogTitle>
          <DialogDescription>{item.title}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-3">
            {to === "bot" && targetBots.length > 0 ? (
              <div className="space-y-1.5">
                <Label htmlFor="bot-item-handoff-target-bot">
                  <T>Target bot</T>
                </Label>
                <Select
                  value={selectedBot}
                  onValueChange={(value) => setSelectedBot(value ?? currentBotValue)}
                >
                  <SelectTrigger size="sm" id="bot-item-handoff-target-bot">
                    <SelectValue>
                      {selectedBot === currentBotValue
                        ? gt("Current bot")
                        : (targetBots.find((candidate) => candidate.id === selectedBot)?.name ??
                          selectedBot)}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {allowCurrentBot ? (
                      <SelectItem value={currentBotValue}>{gt("Current bot")}</SelectItem>
                    ) : null}
                    {targetBots.map((candidate) => (
                      <SelectItem key={candidate.id} value={candidate.id}>
                        {candidate.name}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="bot-item-handoff-note">
                <T>Note (optional)</T>
              </Label>
              <Textarea
                id="bot-item-handoff-note"
                rows={3}
                value={note}
                placeholder={gt("Add context for whoever picks this up.")}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>
            <p className="text-xs text-muted-foreground">{messages(ASSIGNEE_LABELS[to])}</p>
          </div>
        </DialogPanel>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" size="sm" disabled={busy} />}>
            <T>Cancel</T>
          </DialogClose>
          <Button
            size="sm"
            disabled={
              busy || (to === "bot" && !allowCurrentBot && resolvedTargetBotId === undefined)
            }
            onClick={() => onConfirm(note, resolvedTargetBotId)}
          >
            <T>Hand off</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

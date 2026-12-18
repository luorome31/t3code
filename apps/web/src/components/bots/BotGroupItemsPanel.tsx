import {
  botItemHasLiveRuntimeRequest,
  botItemStatusTransitions,
} from "@t3tools/client-runtime/bots";
import {
  BOT_HANDOFF_NOTE_MAX_CHARS,
  BOT_ITEM_BODY_MAX_CHARS,
  BOT_ITEM_SUGGESTED_REPLIES_MAX,
  BOT_ITEM_SUGGESTED_REPLY_MAX_CHARS,
  BOT_ITEM_TITLE_MAX_CHARS,
  BOT_ITEM_WAITING_REASON_MAX_CHARS,
  type BotGroupId,
  type BotGroupItem,
  type BotGroupItemAssignee,
  type BotGroupItemUpsertInput,
  type BotGroupMember,
  type BotGroupRoom,
  type BotItemStatus,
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
import { BOT_ITEM_ASSIGNEE_LABELS, BOT_ITEM_STATUS_LABELS } from "./botPanelLabels";
import {
  botGroupItemDraftIssues,
  botGroupItemDraftToUpsertInput,
  botGroupItemHandoffTargets,
  botGroupItemIsWaiting,
  botGroupItemToDraft,
  emptyBotGroupItemDraft,
  type BotGroupItemDraftIssue,
  type BotGroupItemDraftState,
  WHOLE_GROUP_ROOM_VALUE,
} from "./botGroups.logic";

const STATUS_OPTIONS: ReadonlyArray<BotItemStatus> = [
  "open",
  "in_progress",
  "waiting",
  "needs_you",
  "done",
  "closed",
];

function itemIssueMessage(issue: BotGroupItemDraftIssue, gt: ReturnType<typeof useGT>): string {
  switch (issue) {
    case "title_required":
      return gt("Add a title.");
    case "title_too_long":
      return gt("Use at most {max} characters for the title.", { max: BOT_ITEM_TITLE_MAX_CHARS });
    case "body_too_long":
      return gt("Use at most {max} characters for notes.", { max: BOT_ITEM_BODY_MAX_CHARS });
    case "waiting_reason_required":
      return gt("Explain what this item is waiting for.");
    case "waiting_reason_too_long":
      return gt("Use at most {max} characters for the waiting reason.", {
        max: BOT_ITEM_WAITING_REASON_MAX_CHARS,
      });
    case "too_many_replies":
      return gt("Add at most {count} suggested replies.", {
        count: BOT_ITEM_SUGGESTED_REPLIES_MAX,
      });
    case "reply_too_long":
      return gt("Keep each suggested reply to at most {max} characters.", {
        max: BOT_ITEM_SUGGESTED_REPLY_MAX_CHARS,
      });
  }
}

export function BotGroupItemDialog({
  groupId,
  item,
  members,
  rooms,
  defaultRoomId,
  onClose,
  onSave,
}: {
  readonly groupId: BotGroupId;
  readonly item: BotGroupItem | null;
  readonly members: ReadonlyArray<BotGroupMember>;
  readonly rooms: ReadonlyArray<BotGroupRoom>;
  readonly defaultRoomId: string;
  readonly onClose: () => void;
  readonly onSave: (input: BotGroupItemUpsertInput) => Promise<string | null | undefined>;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [draft, setDraft] = useState<BotGroupItemDraftState>(() =>
    item ? botGroupItemToDraft(item) : emptyBotGroupItemDraft(defaultRoomId, "user"),
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const requestIdRef = useRef<string | null>(null);
  const waiting = botGroupItemIsWaiting(draft.status);
  const liveRequest = item !== null && botItemHasLiveRuntimeRequest(item);
  const statusOptions =
    item === null
      ? STATUS_OPTIONS
      : STATUS_OPTIONS.filter((option) => {
          if (liveRequest && (option === "in_progress" || option === "open")) return false;
          return option === draft.status || botItemStatusTransitions(item.status).includes(option);
        });
  const update = (patch: Partial<BotGroupItemDraftState>) => {
    requestIdRef.current = null;
    setDraft((current) => ({ ...current, ...patch }));
  };
  const submit = async () => {
    if (saving) return;
    const issues = botGroupItemDraftIssues(draft);
    if (issues.length > 0) {
      setError(itemIssueMessage(issues[0]!, gt));
      return;
    }
    if (requestIdRef.current === null) {
      requestIdRef.current = randomUUID();
    }
    const input = botGroupItemDraftToUpsertInput(
      draft,
      groupId,
      item === null ? requestIdRef.current : undefined,
    );
    if (input === null) {
      setError(gt("Could not save this item."));
      return;
    }
    setError(null);
    setSaving(true);
    const failure = await onSave(input);
    setSaving(false);
    if (failure === undefined) return;
    if (failure !== null) {
      setError(failure);
      return;
    }
    onClose();
  };
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : !saving && onClose())}>
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{item === null ? gt("New item") : gt("Edit item")}</DialogTitle>
          <DialogDescription>
            <T>Shared group items track work and handoffs between members and you.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <fieldset disabled={saving} className="min-w-0 space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="bot-group-item-title">
                <T>Title</T>
              </Label>
              <Input
                id="bot-group-item-title"
                maxLength={BOT_ITEM_TITLE_MAX_CHARS}
                value={draft.title}
                placeholder={gt("e.g. Review failing CI")}
                onChange={(event) => update({ title: event.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bot-group-item-body">
                <T>Notes</T>
              </Label>
              <Textarea
                id="bot-group-item-body"
                rows={3}
                maxLength={BOT_ITEM_BODY_MAX_CHARS}
                value={draft.body}
                onChange={(event) => update({ body: event.target.value })}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="bot-group-item-status">
                  <T>Status</T>
                </Label>
                <Select
                  value={draft.status}
                  onValueChange={(value) => update({ status: value as BotItemStatus })}
                >
                  <SelectTrigger size="sm" id="bot-group-item-status">
                    <SelectValue>{messages(BOT_ITEM_STATUS_LABELS[draft.status])}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {statusOptions.map((option) => (
                      <SelectItem key={option} value={option}>
                        {messages(BOT_ITEM_STATUS_LABELS[option])}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="bot-group-item-assignee">
                  <T>Assignee</T>
                </Label>
                <Select
                  value={draft.assignee}
                  onValueChange={(value) => update({ assignee: value ?? "user" })}
                >
                  <SelectTrigger size="sm" id="bot-group-item-assignee">
                    <SelectValue>
                      {draft.assignee === "user"
                        ? messages(BOT_ITEM_ASSIGNEE_LABELS.user)
                        : (members.find((member) => member.botId === draft.assignee)?.name ??
                          draft.assignee)}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value="user">{messages(BOT_ITEM_ASSIGNEE_LABELS.user)}</SelectItem>
                    {members.map((member) => (
                      <SelectItem key={member.botId} value={member.botId}>
                        {member.name}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            </div>
            {item === null ? (
              <div className="space-y-1.5">
                <Label htmlFor="bot-group-item-room">
                  <T>Room</T>
                </Label>
                <Select
                  value={draft.roomId.length === 0 ? WHOLE_GROUP_ROOM_VALUE : draft.roomId}
                  onValueChange={(value) =>
                    update({ roomId: value === WHOLE_GROUP_ROOM_VALUE ? "" : (value ?? "") })
                  }
                >
                  <SelectTrigger size="sm" id="bot-group-item-room">
                    <SelectValue>
                      {draft.roomId.length === 0
                        ? gt("Whole group")
                        : (rooms.find((room) => room.id === draft.roomId)?.name ?? draft.roomId)}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value={WHOLE_GROUP_ROOM_VALUE}>{gt("Whole group")}</SelectItem>
                    {rooms.map((room) => (
                      <SelectItem key={room.id} value={room.id}>
                        {room.name}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            ) : null}
            {waiting ? (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="bot-group-item-waiting-reason">
                    <T>Waiting reason</T>
                  </Label>
                  <Input
                    id="bot-group-item-waiting-reason"
                    maxLength={BOT_ITEM_WAITING_REASON_MAX_CHARS}
                    value={draft.waitingReason}
                    placeholder={gt("What is blocking this item?")}
                    onChange={(event) => update({ waitingReason: event.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="bot-group-item-suggested-replies">
                    <T>Suggested replies</T>
                  </Label>
                  <Textarea
                    id="bot-group-item-suggested-replies"
                    rows={2}
                    value={draft.suggestedRepliesText}
                    placeholder={gt("One reply per line")}
                    onChange={(event) => update({ suggestedRepliesText: event.target.value })}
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
          <DialogClose render={<Button variant="outline" size="sm" disabled={saving} />}>
            <T>Cancel</T>
          </DialogClose>
          <Button size="sm" disabled={saving} onClick={() => void submit()}>
            {saving ? gt("Saving…") : item === null ? gt("Create item") : gt("Save item")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

export function BotGroupItemHandoffDialog({
  item,
  members,
  onClose,
  onConfirm,
}: {
  readonly item: BotGroupItem;
  readonly members: ReadonlyArray<BotGroupMember>;
  readonly onClose: () => void;
  readonly onConfirm: (
    to: BotGroupItemAssignee,
    note: string,
    clientRequestId: string,
  ) => Promise<string | null | undefined>;
}) {
  const gt = useGT();
  const targets = botGroupItemHandoffTargets(item, members);
  const targetKey = (target: BotGroupItemAssignee): string =>
    target.kind === "user" ? "user" : target.botId;
  const targetLabel = (target: BotGroupItemAssignee): string =>
    target.kind === "user"
      ? gt("You")
      : (members.find((member) => member.botId === target.botId)?.name ?? target.botId);
  const [selectedKey, setSelectedKey] = useState(() => {
    const first = targets[0];
    return first === undefined ? "user" : targetKey(first);
  });
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const requestIdRef = useRef<string | null>(null);
  const selectedTarget = targets.find((target) => targetKey(target) === selectedKey) ?? targets[0];
  const submit = async () => {
    if (saving || selectedTarget === undefined) return;
    if (requestIdRef.current === null) {
      requestIdRef.current = randomUUID();
    }
    setError(null);
    setSaving(true);
    const failure = await onConfirm(selectedTarget, note, requestIdRef.current);
    setSaving(false);
    if (failure === undefined) return;
    if (failure !== null) {
      setError(failure);
      return;
    }
    onClose();
  };
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : !saving && onClose())}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>Hand off item</T>
          </DialogTitle>
          <DialogDescription>{item.title}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="bot-group-handoff-target">
                <T>Assign to</T>
              </Label>
              <Select
                value={selectedKey}
                onValueChange={(value) => {
                  requestIdRef.current = null;
                  setSelectedKey(value ?? "user");
                }}
              >
                <SelectTrigger size="sm" id="bot-group-handoff-target">
                  <SelectValue>
                    {selectedTarget === undefined ? "" : targetLabel(selectedTarget)}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {targets.map((target) => (
                    <SelectItem key={targetKey(target)} value={targetKey(target)}>
                      {targetLabel(target)}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bot-group-handoff-note">
                <T>Note (optional)</T>
              </Label>
              <Textarea
                id="bot-group-handoff-note"
                rows={3}
                maxLength={BOT_HANDOFF_NOTE_MAX_CHARS}
                value={note}
                placeholder={gt("Add context for whoever picks this up.")}
                onChange={(event) => {
                  requestIdRef.current = null;
                  setNote(event.target.value);
                }}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              <T>
                Handing off updates the assignee and status. Waiting items resume when handed to a
                bot.
              </T>
            </p>
            {error ? (
              <p className="text-sm text-destructive" role="alert">
                {error}
              </p>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" size="sm" disabled={saving} />}>
            <T>Cancel</T>
          </DialogClose>
          <Button
            size="sm"
            disabled={saving || selectedTarget === undefined}
            onClick={() => void submit()}
          >
            {saving ? gt("Handing off…") : gt("Hand off")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

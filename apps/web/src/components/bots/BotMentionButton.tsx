import { botCoversProject, matchBotMentionCandidates } from "@t3tools/client-runtime/bots";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  type BotId,
  type BotMentionResult,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { msg, T, useGT, useMessages } from "gt-react";
import { BotIcon, SendIcon } from "lucide-react";
import { useRef, useState } from "react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { m } from "../../i18n/messages";
import { randomUUID } from "../../lib/utils";
import { useEnvironmentQuery } from "../../state/query";
import { readEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { Badge } from "../ui/badge";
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
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { Textarea } from "../ui/textarea";
import { BotAvatar } from "./BotAvatar";

const DELIVERY_LABELS: Record<BotMentionResult["delivery"], string> = {
  started: msg("Started", { $context: "bot mention delivery" }),
  queued: msg("Queued", { $context: "bot mention delivery" }),
  steered: msg("Steered", { $context: "bot mention delivery" }),
  restarted: msg("Restarted", { $context: "bot mention delivery" }),
};

export function BotMentionButton({
  environmentId,
  threadId,
  projectId,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly projectId?: string | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const canMention = useAtomValue(serverEnvironment.mentionBot.permissionAtom(environmentId));
  const botsEnabled = useEnvironmentSettings(environmentId, (settings) => settings.botsEnabled);
  const botsQuery = useEnvironmentQuery(
    serverEnvironment.botsLive({ environmentId, input: {} }),
    messages,
  );
  const mention = useAtomCommand(serverEnvironment.mentionBot, {
    label: "bot mention",
    reportFailure: false,
  });
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedBotId, setSelectedBotId] = useState<BotId | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BotMentionResult | null>(null);
  const requestIdRef = useRef<string | null>(null);

  const bots = (botsQuery.data?.bots ?? []).filter(
    (bot) => projectId == null || botCoversProject(bot, projectId as ProjectId),
  );
  const candidates = matchBotMentionCandidates(bots, query);

  const openDialog = () => {
    setError(null);
    setResult(null);
    setOpen(true);
  };

  const submit = async () => {
    const trimmed = text.trim();
    if (
      busy ||
      !canMention ||
      selectedBotId === null ||
      trimmed.length === 0 ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    const clientRequestId = requestIdRef.current ?? randomUUID();
    requestIdRef.current = clientRequestId;
    const response = await mention({
      environmentId,
      input: {
        targetBotId: selectedBotId,
        sourceThreadId: threadId,
        text: trimmed,
        clientRequestId,
      },
    });
    setBusy(false);
    if (response._tag === "Failure") {
      if (!isAtomCommandInterrupted(response)) {
        const cause = squashAtomCommandFailure(response);
        setError(
          cause instanceof Error ? (thrownErrorMessage(cause, m) ?? cause.message) : String(cause),
        );
      }
      return;
    }
    requestIdRef.current = null;
    setResult(response.value);
    setText("");
  };

  if (!botsEnabled) return null;

  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={gt("Mention a bot")}
              disabled={!canMention}
              onClick={openDialog}
            />
          }
        >
          <BotIcon className="size-4" />
        </TooltipTrigger>
        <TooltipPopup side="top">
          <T>Mention a bot</T>
        </TooltipPopup>
      </Tooltip>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next && !busy) setOpen(false);
        }}
      >
        <DialogPopup className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              <T>Mention a bot</T>
            </DialogTitle>
            <DialogDescription>
              <T>
                The bot works in its own thread with its own home and memory. This does not start a
                turn in the current conversation.
              </T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            {result ? (
              <div className="space-y-3 rounded-md border border-border/60 px-3 py-2" role="status">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <Badge variant="success">
                    <T>Mention sent</T>
                  </Badge>
                  <span>{messages(DELIVERY_LABELS[result.delivery])}</span>
                </div>
                <Button
                  size="xs"
                  variant="outline"
                  render={
                    <Link
                      to="/$environmentId/$threadId"
                      params={buildThreadRouteParams(
                        scopeThreadRef(environmentId, result.threadId),
                      )}
                    />
                  }
                  onClick={() => setOpen(false)}
                >
                  <T>Open bot thread</T>
                </Button>
              </div>
            ) : (
              <fieldset disabled={busy} className="min-w-0 space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="bot-mention-search">
                    <T>Bot</T>
                  </Label>
                  <Input
                    id="bot-mention-search"
                    value={query}
                    placeholder={gt("Search bots")}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                  {botsQuery.error ? (
                    <p className="text-sm text-destructive" role="status">
                      {botsQuery.error}
                    </p>
                  ) : bots.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      <T>No bots in this project yet. Create one in Settings → Bots.</T>
                    </p>
                  ) : candidates.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      <T>No matching bots.</T>
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {candidates.map((bot) => (
                        <Button
                          key={bot.id}
                          size="xs"
                          variant={selectedBotId === bot.id ? "default" : "outline"}
                          aria-pressed={selectedBotId === bot.id}
                          onClick={() => {
                            if (bot.id !== selectedBotId) requestIdRef.current = null;
                            setSelectedBotId(bot.id);
                          }}
                        >
                          <BotAvatar bot={bot} size="xs" />
                          {bot.name}
                        </Button>
                      ))}
                    </div>
                  )}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="bot-mention-message">
                    <T>Message</T>
                  </Label>
                  <Textarea
                    id="bot-mention-message"
                    rows={3}
                    value={text}
                    placeholder={gt("What should this bot look into?")}
                    onChange={(event) => {
                      requestIdRef.current = null;
                      setText(event.target.value);
                    }}
                  />
                </div>
              </fieldset>
            )}
            {error ? (
              <p className="text-sm text-destructive" role="alert">
                {error}
              </p>
            ) : null}
          </DialogPanel>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" size="sm" disabled={busy} />}>
              {result ? <T>Close</T> : <T>Cancel</T>}
            </DialogClose>
            {result ? null : (
              <Button
                size="sm"
                disabled={busy || !canMention || selectedBotId === null || text.trim().length === 0}
                onClick={() => void submit()}
              >
                <SendIcon />
                {busy ? gt("Sending…") : gt("Mention bot")}
              </Button>
            )}
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </>
  );
}

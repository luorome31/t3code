import { BOT_TOOL_CAPABILITIES } from "@t3tools/client-runtime/bots";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  type Bot,
  type BotToolPolicyResult,
  type EnvironmentId,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";
import { useEnvironmentQuery } from "../../state/query";
import { readEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import {
  botToolPolicyDraftChanged,
  botToolPolicyDraftFromPolicy,
  botToolPolicyDraftIssue,
  botToolPolicyDraftToPolicy,
  toggleBotCapability,
  type BotToolPolicyDraft,
  type BotToolPolicyDraftIssue,
} from "./botIntelligence.logic";
import { BotFormField } from "./BotFormField";
import { botActionErrorText } from "./botPanelHelpers";
import { BOT_TOOL_CAPABILITY_LABELS, BOT_TOOL_POLICY_MODE_LABELS } from "./botPanelLabels";

const POLICY_MODES = ["inherit", "override"] as const;

function toolPolicyIssueText(issue: BotToolPolicyDraftIssue, gt: ReturnType<typeof useGT>): string {
  switch (issue) {
    case "capability_conflict":
      return gt("A capability cannot be both allowed and denied.");
    case "override_requires_capability":
      return gt("An override policy must allow at least one capability or all capabilities.");
    case "too_many_tools":
      return gt("Add at most 200 allowed tools.");
    case "tool_name_too_long":
      return gt("A tool name is too long.");
    case "too_many_mcp_servers":
      return gt("Add at most 50 allowed MCP servers.");
    case "mcp_server_too_long":
      return gt("An MCP server name is too long.");
  }
}

export function BotToolPolicyPanel({
  environmentId,
  bot,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
}) {
  const messages = useMessages();
  const gt = useGT();
  const [notice, setNotice] = useState<string | null>(null);
  const policyQuery = useEnvironmentQuery(
    serverEnvironment.botsToolPolicyGet({ environmentId, input: { botId: bot.id } }),
    messages,
  );
  const result = policyQuery.data;
  return (
    <section className="space-y-4">
      <div className="space-y-1">
        <h3 className="text-sm font-medium">
          <T>Tool policy</T>
        </h3>
        <p className="text-xs text-muted-foreground">
          <T>
            Enforced across T3 built-in MCP tools (tools/list, tool_search, and call guards).
            Provider-native shell and file tools follow the bot's runtime mode and sandbox
            boundaries.
          </T>
        </p>
      </div>
      {policyQuery.error ? (
        <p className="text-sm text-destructive" role="status">
          {policyQuery.error}
        </p>
      ) : !result ? (
        <p className="text-sm text-muted-foreground" role="status">
          <T>Loading tool policy…</T>
        </p>
      ) : (
        <BotToolPolicyEditor
          key={`${result.botId}:${JSON.stringify(result.policy)}`}
          environmentId={environmentId}
          botId={bot.id}
          result={result}
          onEdited={() => setNotice(null)}
          onSaved={() => {
            setNotice(gt("Tool policy saved."));
            policyQuery.refresh();
          }}
        />
      )}
      {notice ? (
        <p className="text-sm text-muted-foreground" role="status">
          {notice}
        </p>
      ) : null}
    </section>
  );
}

function BotToolPolicyEditor({
  environmentId,
  botId,
  result,
  onEdited,
  onSaved,
}: {
  readonly environmentId: EnvironmentId;
  readonly botId: Bot["id"];
  readonly result: BotToolPolicyResult;
  readonly onEdited: () => void;
  readonly onSaved: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const canSet = useAtomValue(serverEnvironment.botsToolPolicySet.permissionAtom(environmentId));
  const setToolPolicy = useAtomCommand(serverEnvironment.botsToolPolicySet, {
    label: "bot tool policy set",
    reportFailure: false,
  });
  const [draft, setDraftState] = useState<BotToolPolicyDraft>(() =>
    botToolPolicyDraftFromPolicy(result.policy),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const issue = botToolPolicyDraftIssue(draft);
  const changed = botToolPolicyDraftChanged(draft, result.policy);
  const setDraft = (update: (current: BotToolPolicyDraft) => BotToolPolicyDraft) => {
    onEdited();
    setDraftState(update);
  };

  const save = async () => {
    if (saving || !canSet || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
      return;
    }
    const policy = botToolPolicyDraftToPolicy(draft);
    if (policy === null) return;
    setSaving(true);
    setError(null);
    const response = await setToolPolicy({
      environmentId,
      input: { botId, policy },
    });
    setSaving(false);
    if (response._tag === "Failure") {
      if (!isAtomCommandInterrupted(response)) {
        setError(botActionErrorText(squashAtomCommandFailure(response)));
      }
      return;
    }
    onSaved();
  };

  const effective = result.effective;
  const effectiveAllowed = effective.allowedCapabilities
    .map((capability) => messages(BOT_TOOL_CAPABILITY_LABELS[capability]))
    .join(", ");
  const effectiveDenied = effective.deniedCapabilities
    .map((capability) => messages(BOT_TOOL_CAPABILITY_LABELS[capability]))
    .join(", ");

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <p className="text-xs font-medium text-muted-foreground">
          <T>Mode</T>
        </p>
        <ToggleGroup
          aria-label={gt("Tool policy mode")}
          value={[draft.mode]}
          disabled={saving || !canSet}
          onValueChange={(values) => {
            const mode = values[0];
            if (mode === "inherit" || mode === "override") {
              setDraft((current) => ({ ...current, mode }));
            }
          }}
        >
          {POLICY_MODES.map((mode) => (
            <Toggle key={mode} value={mode}>
              {messages(BOT_TOOL_POLICY_MODE_LABELS[mode])}
            </Toggle>
          ))}
        </ToggleGroup>
      </div>
      <div className="flex items-center justify-between gap-2 rounded-md border border-border/60 px-3 py-2">
        <div className="min-w-0 space-y-0.5">
          <p className="text-sm font-medium">
            <T>Read-only</T>
          </p>
          <p className="text-xs text-muted-foreground">
            <T>
              Block write actions across T3 built-in MCP tools (provider-native shell commands still
              follow runtime mode).
            </T>
          </p>
        </div>
        <Switch
          checked={draft.readOnly}
          disabled={saving || !canSet}
          aria-label={gt("Read-only tool policy")}
          onCheckedChange={(checked) =>
            setDraft((current) => ({ ...current, readOnly: checked === true }))
          }
        />
      </div>
      <BotFormField label={gt("Allowed capabilities")} htmlFor="bot-policy-allowed-mode">
        <Select
          value={draft.allowedCapabilitiesMode}
          disabled={saving || !canSet}
          onValueChange={(value) =>
            setDraft((current) => ({
              ...current,
              allowedCapabilitiesMode: value as BotToolPolicyDraft["allowedCapabilitiesMode"],
              ...(value === "all" ? { allowedCapabilities: [] } : {}),
            }))
          }
        >
          <SelectTrigger size="sm" id="bot-policy-allowed-mode">
            <SelectValue>
              {draft.allowedCapabilitiesMode === "all"
                ? gt("All capabilities")
                : gt("Selected capabilities")}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup>
            <SelectItem value="all">{gt("All capabilities")}</SelectItem>
            <SelectItem value="custom">{gt("Selected capabilities")}</SelectItem>
          </SelectPopup>
        </Select>
      </BotFormField>
      {draft.allowedCapabilitiesMode === "custom" ? (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {BOT_TOOL_CAPABILITIES.map((capability) => {
            const id = `bot-policy-allowed-${capability}`;
            return (
              <div key={capability} className="flex items-center gap-2">
                <Checkbox
                  id={id}
                  checked={draft.allowedCapabilities.includes(capability)}
                  disabled={saving || !canSet}
                  onCheckedChange={(checked) =>
                    setDraft((current) => ({
                      ...current,
                      allowedCapabilities: toggleBotCapability(
                        current.allowedCapabilities,
                        capability,
                      ),
                      deniedCapabilities:
                        checked === true
                          ? current.deniedCapabilities.filter((value) => value !== capability)
                          : current.deniedCapabilities,
                    }))
                  }
                />
                <Label htmlFor={id}>{messages(BOT_TOOL_CAPABILITY_LABELS[capability])}</Label>
              </div>
            );
          })}
        </div>
      ) : null}
      <div className="space-y-1.5">
        <p className="text-xs font-medium text-muted-foreground">
          <T>Denied capabilities</T>
        </p>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {BOT_TOOL_CAPABILITIES.map((capability) => {
            const id = `bot-policy-denied-${capability}`;
            const blockedByAllowList =
              draft.allowedCapabilitiesMode === "custom" &&
              draft.allowedCapabilities.includes(capability);
            return (
              <div key={capability} className="flex items-center gap-2">
                <Checkbox
                  id={id}
                  checked={draft.deniedCapabilities.includes(capability)}
                  disabled={saving || !canSet || blockedByAllowList}
                  onCheckedChange={() =>
                    setDraft((current) => ({
                      ...current,
                      deniedCapabilities: toggleBotCapability(
                        current.deniedCapabilities,
                        capability,
                      ),
                    }))
                  }
                />
                <Label htmlFor={id}>{messages(BOT_TOOL_CAPABILITY_LABELS[capability])}</Label>
              </div>
            );
          })}
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <BotFormField label={gt("Allowed tools")} htmlFor="bot-policy-allowed-tools">
          <Textarea
            id="bot-policy-allowed-tools"
            rows={2}
            readOnly={!canSet || saving}
            placeholder={gt("One tool name per line")}
            value={draft.allowedTools}
            onChange={(event) =>
              setDraft((current) => ({ ...current, allowedTools: event.target.value }))
            }
          />
        </BotFormField>
        <BotFormField label={gt("Allowed MCP servers")} htmlFor="bot-policy-allowed-servers">
          <Textarea
            id="bot-policy-allowed-servers"
            rows={2}
            readOnly={!canSet || saving}
            placeholder={gt("One server name per line")}
            value={draft.allowedMcpServers}
            onChange={(event) =>
              setDraft((current) => ({ ...current, allowedMcpServers: event.target.value }))
            }
          />
        </BotFormField>
      </div>
      {issue ? (
        <p className="text-xs text-destructive" role="status">
          {toolPolicyIssueText(issue, gt)}
        </p>
      ) : null}
      <div className="space-y-2 rounded-md border border-border/60 px-3 py-2">
        <p className="text-xs font-medium text-muted-foreground">
          <T>Effective policy</T>
        </p>
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <Badge variant="outline" size="sm">
            {messages(BOT_TOOL_POLICY_MODE_LABELS[effective.mode])}
          </Badge>
          {effective.readOnly ? (
            <Badge variant="warning" size="sm">
              <T>Read-only</T>
            </Badge>
          ) : null}
        </div>
        <p className="text-xs">
          <span className="text-muted-foreground">
            <T>Allowed:</T>
          </span>{" "}
          {effectiveAllowed.length > 0 ? effectiveAllowed : gt("None")}
        </p>
        {effective.deniedCapabilities.length > 0 ? (
          <p className="text-xs">
            <span className="text-muted-foreground">
              <T>Denied:</T>
            </span>{" "}
            {effectiveDenied}
          </p>
        ) : null}
        {effective.allowedTools ? (
          <p className="text-xs">
            <span className="text-muted-foreground">
              <T>Allowed tools:</T>
            </span>{" "}
            {effective.allowedTools.join(", ")}
          </p>
        ) : null}
        {effective.allowedMcpServers ? (
          <p className="text-xs">
            <span className="text-muted-foreground">
              <T>Allowed MCP servers:</T>
            </span>{" "}
            {effective.allowedMcpServers.join(", ")}
          </p>
        ) : null}
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">
            <T>Enforcement details</T>
          </summary>
          <div className="mt-1.5 space-y-1.5">
            <div>
              <p className="font-medium text-foreground">
                <T>Enforced by T3</T>
              </p>
              <ul className="list-disc space-y-0.5 pl-4">
                {result.enforcement.enforced.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
            <div>
              <p className="font-medium text-foreground">
                <T>Depends on provider sandbox</T>
              </p>
              <ul className="list-disc space-y-0.5 pl-4">
                {result.enforcement.sandboxDependent.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          </div>
        </details>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={saving || !changed}
          onClick={() => {
            setError(null);
            onEdited();
            setDraftState(botToolPolicyDraftFromPolicy(result.policy));
          }}
        >
          <T>Reset</T>
        </Button>
        <Button
          size="sm"
          disabled={saving || !canSet || issue !== null || !changed}
          onClick={() => void save()}
        >
          {saving ? gt("Saving…") : gt("Save policy")}
        </Button>
      </div>
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

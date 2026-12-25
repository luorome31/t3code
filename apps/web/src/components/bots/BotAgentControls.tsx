import { botUpdateInput, resolveBotFollowUpPolicy } from "@t3tools/client-runtime/bots";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  isBotError,
  type Bot,
  type BotFollowUpPolicy,
  type EnvironmentId,
  type ModelSelection,
  type ProviderInteractionMode,
  type RuntimeMode,
} from "@t3tools/contracts";
import { msg, mSource, T, useGT, useMessages, type Msg } from "gt-react";
import { useState } from "react";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import type { MessageResolver } from "../../i18n/messages";
import { randomUUID } from "../../lib/utils";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { useEnvironment } from "../../state/environments";
import { readEnvironmentScope } from "../../state/session";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import {
  runtimeModeConfig,
  runtimeModeDenial,
  runtimeModeOptions,
} from "../chat/runtimeModeConfig";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../settings/settingsLayout";

const FOLLOW_UP_LABELS: Record<BotFollowUpPolicy, string | Msg> = {
  queue: msg({ context: "bot busy follow-up policy" })`Queue`,
  steer: msg({ context: "bot busy follow-up policy" })`Steer`,
};

const FOLLOW_UP_DESCRIPTIONS: Record<BotFollowUpPolicy, string | Msg> = {
  queue: msg`Wait for the current turn to finish before handling a new message.`,
  steer: msg`Send a new message into the turn the bot is already running.`,
};

const INTERACTION_MODE_LABELS: Record<ProviderInteractionMode, string | Msg> = {
  default: msg({ context: "bot interaction mode" })`Default`,
  plan: msg({ context: "bot interaction mode" })`Plan`,
};

const INTERACTION_MODE_DESCRIPTIONS: Record<ProviderInteractionMode, string | Msg> = {
  default: msg`Let the bot act on requests directly.`,
  plan: msg`Have the bot plan before making changes.`,
};

function errorText(cause: unknown, resolve: MessageResolver = mSource) {
  return cause instanceof Error ? (thrownErrorMessage(cause, resolve) ?? cause.message) : String(cause);
}

export function BotAgentControls({
  environmentId,
  bot,
  onChanged,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly onChanged: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const settings = useEnvironmentSettings(environmentId);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const environment = useEnvironment(environmentId);
  const canSwitch = useAtomValue(serverEnvironment.switchBotAgent.permissionAtom(environmentId));
  const canUpdate = useAtomValue(serverEnvironment.upsertBot.permissionAtom(environmentId));
  const switchAgent = useAtomCommand(serverEnvironment.switchBotAgent, {
    label: "bot switch agent",
    reportFailure: false,
  });
  const updateBot = useAtomCommand(serverEnvironment.upsertBot, {
    label: "bot follow-up policy",
    reportFailure: false,
  });
  const [switchBusy, setSwitchBusy] = useState(false);
  const [policyBusy, setPolicyBusy] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const [policyError, setPolicyError] = useState<string | null>(null);

  const instanceEntries = providerInstanceEntriesFor(providers, settings, bot.homeProjectId);
  const activeInstanceId = bot.modelSelection.instanceId;
  const activeModel = bot.modelSelection.model;
  const modelOptionsByInstance = getCustomModelOptionsByInstance(
    settings,
    providers,
    activeInstanceId,
    activeModel,
  );
  const managedPolicy = environment?.serverConfig?.managedPolicy;
  const followUpPolicy = resolveBotFollowUpPolicy(bot);

  const switchTo = async (
    modelSelection: ModelSelection,
    modes: {
      readonly runtimeMode?: RuntimeMode;
      readonly interactionMode?: ProviderInteractionMode;
    } = {},
  ) => {
    if (
      switchBusy ||
      !canSwitch ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    setSwitchBusy(true);
    setSwitchError(null);
    const result = await switchAgent({
      environmentId,
      input: {
        botId: bot.id,
        modelSelection,
        ...(modes.runtimeMode === undefined || modes.runtimeMode === bot.runtimeMode
          ? {}
          : { runtimeMode: modes.runtimeMode }),
        ...(modes.interactionMode === undefined || modes.interactionMode === bot.interactionMode
          ? {}
          : { interactionMode: modes.interactionMode }),
        clientRequestId: randomUUID(),
      },
    });
    setSwitchBusy(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const cause = squashAtomCommandFailure(result);
        setSwitchError(
          isBotError(cause) && cause.reason === "mode_ceiling"
            ? gt`This connection limits the mode this bot can use. Choose a lower runtime or interaction mode.`
            : errorText(cause, messages),
        );
      }
      return;
    }
    onChanged();
  };

  const updateFollowUp = async (next: BotFollowUpPolicy) => {
    if (
      policyBusy ||
      !canUpdate ||
      next === followUpPolicy ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    setPolicyBusy(true);
    setPolicyError(null);
    const result = await updateBot({
      environmentId,
      input: botUpdateInput(bot, { followUpPolicy: next }, { clientRequestId: randomUUID() }),
    });
    setPolicyBusy(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setPolicyError(errorText(squashAtomCommandFailure(result), messages));
      }
      return;
    }
    onChanged();
  };

  const busy = switchBusy || policyBusy;
  return (
    <section className="@container space-y-3">
      <h3 className="text-sm font-medium">
        <T>Agent and follow-up</T>
      </h3>
      <div className="space-y-3">
        <div className="min-w-0 space-y-1.5">
          <Label>
            <T>Model</T>
          </Label>
          <div>
            <ProviderModelPicker
              environmentId={environmentId}
              disabled={busy || !canSwitch}
              activeInstanceId={activeInstanceId}
              model={activeModel}
              lockedProvider={null}
              instanceEntries={instanceEntries}
              modelOptionsByInstance={modelOptionsByInstance}
              isComposerOwned={false}
              triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
              onInstanceModelChange={(instanceId, model) => {
                const selection =
                  instanceId === activeInstanceId && model === activeModel
                    ? bot.modelSelection
                    : { instanceId, model };
                void switchTo(selection);
              }}
            />
          </div>
        </div>
        <div className="grid grid-cols-1 gap-3 @[19rem]:grid-cols-2">
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="bot-home-runtime-mode">
              <T>Runtime mode</T>
            </Label>
            <Select
              value={bot.runtimeMode}
              disabled={busy || !canSwitch}
              onValueChange={(mode) =>
                void switchTo(bot.modelSelection, { runtimeMode: mode as RuntimeMode })
              }
            >
              <SelectTrigger size="sm" id="bot-home-runtime-mode" className="min-w-0">
                <SelectValue>{messages(runtimeModeConfig[bot.runtimeMode].label)}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {runtimeModeOptions.map((mode) => {
                  const option = runtimeModeConfig[mode];
                  const denied = runtimeModeDenial(managedPolicy, mode, messages);
                  const Icon = option.icon;
                  return (
                    <SelectItem key={mode} value={mode} disabled={denied !== undefined}>
                      <span className="flex min-w-0 items-center gap-2">
                        <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                        <span className="min-w-0">
                          <span className="block truncate">{messages(option.label)}</span>
                          <span className="block max-w-72 truncate text-xs text-muted-foreground">
                            {denied ?? messages(option.description)}
                          </span>
                        </span>
                      </span>
                    </SelectItem>
                  );
                })}
              </SelectPopup>
            </Select>
          </div>
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="bot-home-interaction-mode">
              <T>Interaction mode</T>
            </Label>
            <Select
              value={bot.interactionMode}
              disabled={busy || !canSwitch}
              onValueChange={(mode) =>
                void switchTo(bot.modelSelection, {
                  interactionMode: mode as ProviderInteractionMode,
                })
              }
            >
              <SelectTrigger size="sm" id="bot-home-interaction-mode" className="min-w-0">
                <SelectValue>{messages(INTERACTION_MODE_LABELS[bot.interactionMode])}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {(["default", "plan"] as const).map((mode) => (
                  <SelectItem key={mode} value={mode}>
                    <span className="min-w-0">
                      <span className="block truncate">
                        {messages(INTERACTION_MODE_LABELS[mode])}
                      </span>
                      <span className="block max-w-72 truncate text-xs text-muted-foreground">
                        {messages(INTERACTION_MODE_DESCRIPTIONS[mode])}
                      </span>
                    </span>
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        </div>
      </div>
      {switchError ? (
        <p className="text-sm text-destructive" role="alert">
          {switchError}
        </p>
      ) : null}
      <div className="min-w-0 space-y-1.5">
        <Label htmlFor="bot-home-follow-up">
          <T>While busy</T>
        </Label>
        <Select
          value={followUpPolicy}
          disabled={busy || !canUpdate}
          onValueChange={(value) => void updateFollowUp(value as BotFollowUpPolicy)}
        >
          <SelectTrigger size="sm" id="bot-home-follow-up" className="min-w-0">
            <SelectValue>{messages(FOLLOW_UP_LABELS[followUpPolicy])}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {(["queue", "steer"] as const).map((policy) => (
              <SelectItem key={policy} value={policy}>
                <span className="min-w-0">
                  <span className="block truncate">{messages(FOLLOW_UP_LABELS[policy])}</span>
                  <span className="block max-w-72 truncate text-xs text-muted-foreground">
                    {messages(FOLLOW_UP_DESCRIPTIONS[policy])}
                  </span>
                </span>
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        <p className="text-xs text-muted-foreground">
          {messages(FOLLOW_UP_DESCRIPTIONS[followUpPolicy])}
        </p>
      </div>
      {policyError ? (
        <p className="text-sm text-destructive" role="alert">
          {policyError}
        </p>
      ) : null}
    </section>
  );
}

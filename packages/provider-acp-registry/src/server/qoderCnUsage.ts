import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import {
  parseTimestampMs,
  tokenCount,
  totalTokens,
  type ProviderUsageReader,
  type TranscriptUsageFormat,
  type UsageRecord,
  type UsageSpeed,
} from "@t3tools/provider-core/server/usage";
import * as HostProcess from "@t3tools/shared/HostProcess";
import type { AcpRegistrySettings } from "../settings.ts";
import { isQoderCn } from "./qoderCn.ts";

const QoderCnScanState = Schema.Struct({ model: Schema.mutableKey(Schema.String) });
type QoderCnScanState = typeof QoderCnScanState.Type;

const QODER_CN_RATE_MODELS: Readonly<Record<string, string>> = {
  qmodel_latest: "dashscope/qwen4-max",
  qmodel_38max: "dashscope/qwen3.8-max",
  qfmodel: "dashscope/qwen3.8-flash",
  mmodel_latest: "tencent/minimax-m4",
  jmodel: "together_ai/stepfun-ai/Step-5",
  dmodel: "deepseek/deepseek-v4-pro",
  dfmodel: "deepseek/deepseek-flash",
  gmodel_latest: "zai/glm-5.4",
  gmodel: "zai/glm-5.3",
  gfmodel: "zai/glm-5.3-flash",
  kmodel_latest: "moonshot/kimi-k3.1-pro",
  mmodel: "minimax/MiniMax-M3.1-Flash",
  xmodel: "xiaomi_mimo/mimo-v2.6-pro",
};

export function qoderCnRateModel(model: string): string {
  return QODER_CN_RATE_MODELS[model.trim().toLowerCase()] ?? model;
}

function asObject(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function sessionIdOf(record: Record<string, unknown>): string {
  return nonEmptyString(record.sessionId) ?? nonEmptyString(record.session_id) ?? "";
}

function businessModelOf(record: Record<string, unknown>): string | undefined {
  const identity = asObject(record.businessIdentity);
  return nonEmptyString(record.businessModelKey) ?? nonEmptyString(identity?.model_key);
}

function usageSpeed(usage: Record<string, unknown>): UsageSpeed {
  const speed = nonEmptyString(usage.speed)?.toLowerCase();
  return speed === "fast" || speed === "ultrafast" ? speed : "standard";
}

function parseUsageTotals(
  value: unknown,
): { readonly totals: UsageRecord["totals"]; readonly cacheCreation1hTokens?: number } | null {
  const usage = asObject(value);
  if (usage === undefined) return null;
  // Qoder's input_tokens includes cache reads and writes.
  const input = tokenCount(usage.input_tokens);
  const cachedInputTokens = Math.min(input, tokenCount(usage.cache_read_input_tokens));
  const cacheCreationTokens = Math.min(
    input - cachedInputTokens,
    tokenCount(usage.cache_creation_input_tokens),
  );
  const totals = {
    uncachedInputTokens: input - cachedInputTokens - cacheCreationTokens,
    cachedInputTokens,
    cacheCreationTokens,
    outputTokens: tokenCount(usage.output_tokens),
    reasoningTokens: 0,
  };
  const cacheCreation = asObject(usage.cache_creation);
  const cacheCreation1hTokens = Math.min(
    cacheCreationTokens,
    tokenCount(cacheCreation?.ephemeral_1h_input_tokens),
  );
  return {
    totals,
    ...(cacheCreation1hTokens > 0 ? { cacheCreation1hTokens } : {}),
  };
}

function rateModelField(model: string): { readonly rateModel?: string } {
  const mapped = QODER_CN_RATE_MODELS[model.trim().toLowerCase()];
  return mapped === undefined ? {} : { rateModel: mapped };
}

function parseRecord(parsed: unknown, state: QoderCnScanState): readonly UsageRecord[] {
  const record = asObject(parsed);
  if (record === undefined) return [];
  const type = record.type;
  const message = asObject(record.message);

  if (type === "runtime-config") {
    const configured = nonEmptyString(record.model);
    if (configured !== undefined) state.model = configured;
    return [];
  }

  if (type === "user") {
    const configured = businessModelOf(record);
    if (configured !== undefined) state.model = configured;
    return [];
  }

  if (type === "assistant") {
    const rawModel = nonEmptyString(message?.model);
    if (rawModel === "<synthetic>") return [];
    // Newer Qoder CN CLIs stamp "auto" on assistant messages regardless of the selected model.
    const placeholder = rawModel !== undefined && rawModel.toLowerCase() === "auto";
    if (rawModel !== undefined && !placeholder) state.model = rawModel;
    const model = placeholder ? state.model || (rawModel ?? "") : (rawModel ?? state.model);
    if (model.length === 0) return [];
    const timestampMs = parseTimestampMs(record.timestamp);
    if (timestampMs === null) return [];
    const usageObject = asObject(message?.usage);
    if (usageObject === undefined) return [];
    const parsedTotals = parseUsageTotals(usageObject);
    if (parsedTotals === null || totalTokens(parsedTotals.totals) === 0) return [];
    const sessionId = sessionIdOf(record);
    const messageId = nonEmptyString(message?.id);
    const requestId =
      nonEmptyString(usageObject.request_id) ??
      nonEmptyString(record.requestId) ??
      nonEmptyString(record.request_id);
    const dedupeKey =
      messageId !== undefined
        ? JSON.stringify(["qodercn", "message", messageId])
        : requestId !== undefined
          ? JSON.stringify(["qodercn", "request", requestId])
          : JSON.stringify([
              "qodercn",
              "assistant",
              sessionId,
              timestampMs,
              model,
              nonEmptyString(record.uuid) ?? "",
            ]);
    return [
      {
        provider: "qodercn",
        timestampMs,
        model,
        ...rateModelField(model),
        sessionId,
        totals: parsedTotals.totals,
        ...(parsedTotals.cacheCreation1hTokens === undefined
          ? {}
          : { cacheCreation1hTokens: parsedTotals.cacheCreation1hTokens }),
        reportedCostUsd: null,
        speed: usageSpeed(usageObject),
        dedupeKey,
      },
    ];
  }

  if (type === "system" && record.subtype === "compact_boundary") {
    const timestampMs = parseTimestampMs(record.timestamp);
    if (timestampMs === null) return [];
    const model = state.model;
    if (model.length === 0) return [];
    const usageObject = asObject(record.compactUsage) ?? asObject(record.usage);
    if (usageObject === undefined) return [];
    const parsedTotals = parseUsageTotals(usageObject);
    if (parsedTotals === null || totalTokens(parsedTotals.totals) === 0) return [];
    const sessionId = sessionIdOf(record);
    const uuid = nonEmptyString(record.uuid);
    const requestIds = Array.isArray(record.modelRequestIds)
      ? record.modelRequestIds.flatMap((value) => {
          const id = nonEmptyString(value);
          return id === undefined ? [] : [id];
        })
      : [];
    const dedupeKey =
      uuid !== undefined
        ? JSON.stringify(["qodercn", "compact", uuid])
        : requestIds.length > 0
          ? JSON.stringify(["qodercn", "compact", "requests", ...requestIds])
          : JSON.stringify(["qodercn", "compact", sessionId, timestampMs, model]);
    return [
      {
        provider: "qodercn",
        timestampMs,
        model,
        ...rateModelField(model),
        sessionId,
        totals: parsedTotals.totals,
        ...(parsedTotals.cacheCreation1hTokens === undefined
          ? {}
          : { cacheCreation1hTokens: parsedTotals.cacheCreation1hTokens }),
        reportedCostUsd: null,
        speed: usageSpeed(usageObject),
        dedupeKey,
      },
    ];
  }

  return [];
}

export const qoderCnUsageFormat: TranscriptUsageFormat<QoderCnScanState> = {
  selectFields: {
    type: true,
    subtype: true,
    timestamp: true,
    sessionId: true,
    session_id: true,
    uuid: true,
    requestId: true,
    request_id: true,
    modelRequestIds: true,
    compactUsage: true,
    usage: true,
    model: true,
    businessModelKey: true,
    businessIdentity: { model_key: true },
    message: { id: true, model: true, usage: true },
  },
  usageMarkers: ['"model"', '"usage"', '"compactUsage"', '"businessModelKey"', '"model_key"'],
  parseLine: (line, state) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return [];
    }
    return parseRecord(parsed, state);
  },
  parseProjected: parseRecord,
  state: { initial: () => ({ model: "" }), schema: QoderCnScanState },
  sharedSessionsAcrossFiles: true,
};

export function qoderCnCommandConfigDir(commandArgs: readonly string[]): string | undefined {
  let dir: string | undefined;
  for (let index = 0; index < commandArgs.length; index += 1) {
    const arg = commandArgs[index];
    if (arg === "--config-dir") {
      const value = commandArgs[index + 1];
      index += 1;
      const normalized = nonEmptyString(value);
      if (normalized !== undefined) dir = normalized;
    } else if (arg?.startsWith("--config-dir=")) {
      const normalized = nonEmptyString(arg.slice("--config-dir=".length));
      if (normalized !== undefined) dir = normalized;
    }
  }
  return dir;
}

export interface QoderCnProjectsDirectoryInput {
  readonly config?: Pick<AcpRegistrySettings, "commandArgs">;
  readonly environment: NodeJS.ProcessEnv;
  readonly hostHome: string;
  readonly platform: NodeJS.Platform;
  readonly path: Pick<Path.Path, "join" | "resolve">;
}

export function resolveQoderCnProjectsDirectory(input: QoderCnProjectsDirectoryInput): string {
  const { config, environment, hostHome, platform, path } = input;
  const home =
    nonEmptyString(platform === "win32" ? environment.USERPROFILE : environment.HOME) || hostHome;
  const argDir = config === undefined ? undefined : qoderCnCommandConfigDir(config.commandArgs);
  const envDir = nonEmptyString(environment.QODERCN_CONFIG_DIR);
  const configuredDir =
    argDir !== undefined
      ? expandHomePath(argDir, home)
      : envDir !== undefined
        ? expandHomePath(envDir, home)
        : undefined;
  if (configuredDir !== undefined) return path.resolve(configuredDir, "projects");

  const rawName = environment.QODERCN_CONFIG_DIR_NAME;
  const configDirName =
    rawName !== undefined && rawName.length > 0 && rawName.length <= 64 ? rawName : ".qoder-cn";
  const cliHome = nonEmptyString(environment.QODERCN_CLI_HOME);
  const base = cliHome === undefined ? home : expandHomePath(cliHome, home);
  return path.resolve(path.join(base, configDirName), "projects");
}

export const qoderCnUsageReader: ProviderUsageReader<AcpRegistrySettings, Path.Path> = {
  kind: "transcripts",
  provider: "qodercn",
  format: qoderCnUsageFormat,
  rateModel: qoderCnRateModel,
  directories: Effect.fn("qoderCnUsageReader.directories")(function* ({ config, environment }) {
    if (config === undefined || !isQoderCn(config)) return [];
    const path = yield* Path.Path;
    const hostHome = yield* HostProcess.HomeDirectory;
    const platform = yield* HostProcess.Platform;
    return [
      {
        dir: resolveQoderCnProjectsDirectory({
          config,
          environment,
          hostHome,
          platform,
          path,
        }),
      },
    ];
  }),
};

// @effect-diagnostics nodeBuiltinImport:off -- Tests cover POSIX and Windows path implementations.
import { describe, expect, it } from "@effect/vitest";
import { ProviderInstanceId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as NodePath from "node:path";

import { AcpRegistrySettings } from "../settings.ts";
import {
  qoderCnCommandConfigDir,
  qoderCnRateModel,
  qoderCnUsageFormat,
  qoderCnUsageReader,
  resolveQoderCnProjectsDirectory,
} from "./qoderCnUsage.ts";

const decodeSettings = Schema.decodeSync(AcpRegistrySettings);

function parseLine(line: unknown, state: { model: string }) {
  return qoderCnUsageFormat.parseLine(JSON.stringify(line), state);
}

describe("Qoder CN usage format", () => {
  it("subtracts Qoder's inclusive cache token counts and maps aliases to API rate models", () => {
    const state = { model: "" };
    const records = parseLine(
      {
        type: "assistant",
        timestamp: "2026-06-01T10:00:00.000Z",
        session_id: "session-1",
        uuid: "uuid-1",
        message: {
          id: "message-1",
          role: "assistant",
          model: "qmodel_latest",
          usage: {
            input_tokens: 168_338,
            cache_read_input_tokens: 167_036,
            cache_creation_input_tokens: 800,
            output_tokens: 120,
            speed: "fast",
            cache_creation: { ephemeral_1h_input_tokens: 300 },
            request_id: "request-1",
          },
        },
      },
      state,
    );

    expect(records).toEqual([
      {
        provider: "qodercn",
        timestampMs: Date.parse("2026-06-01T10:00:00.000Z"),
        model: "qmodel_latest",
        rateModel: "dashscope/qwen4-max",
        sessionId: "session-1",
        totals: {
          uncachedInputTokens: 502,
          cachedInputTokens: 167_036,
          cacheCreationTokens: 800,
          outputTokens: 120,
          reasoningTokens: 0,
        },
        cacheCreation1hTokens: 300,
        reportedCostUsd: null,
        speed: "fast",
        dedupeKey: JSON.stringify(["qodercn", "message", "message-1"]),
      },
    ]);
    expect(state.model).toBe("qmodel_latest");
  });

  it("clamps overlapping cache channels to the inclusive input total", () => {
    const state = { model: "" };
    const overflow = parseLine(
      {
        type: "assistant",
        timestamp: "2026-06-01T10:00:00.000Z",
        message: {
          id: "message-1",
          model: "qmodel_38max",
          usage: {
            input_tokens: 100,
            cache_read_input_tokens: 40,
            cache_creation_input_tokens: 80,
            output_tokens: 5,
          },
        },
      },
      state,
    );
    const readOverflow = parseLine(
      {
        type: "assistant",
        timestamp: "2026-06-01T10:00:01.000Z",
        message: {
          id: "message-2",
          model: "qmodel_38max",
          usage: {
            input_tokens: 100,
            cache_read_input_tokens: 150,
            cache_creation_input_tokens: 50,
            output_tokens: 5,
          },
        },
      },
      state,
    );

    expect(overflow[0]?.totals).toEqual({
      uncachedInputTokens: 0,
      cachedInputTokens: 40,
      cacheCreationTokens: 60,
      outputTokens: 5,
      reasoningTokens: 0,
    });
    expect(readOverflow[0]?.totals).toEqual({
      uncachedInputTokens: 0,
      cachedInputTokens: 100,
      cacheCreationTokens: 0,
      outputTokens: 5,
      reasoningTokens: 0,
    });
  });

  it("tracks the assistant model through model-only lines and attributes compact usage", () => {
    const state = { model: "" };
    expect(
      parseLine(
        {
          type: "system",
          subtype: "compact_boundary",
          timestamp: "2026-06-01T09:00:00.000Z",
          uuid: "compact-before-model",
          compactUsage: { input_tokens: 100, output_tokens: 10 },
        },
        state,
      ),
    ).toEqual([]);
    expect(
      parseLine(
        {
          type: "assistant",
          timestamp: "2026-06-01T09:00:01.000Z",
          sessionId: "session-1",
          uuid: "model-only",
          message: { id: "message-1", role: "assistant", model: "qfmodel" },
        },
        state,
      ),
    ).toEqual([]);
    expect(state.model).toBe("qfmodel");
    expect(
      parseLine(
        {
          type: "assistant",
          timestamp: "2026-06-01T09:00:02.000Z",
          message: {
            id: "synthetic",
            role: "assistant",
            model: "<synthetic>",
            usage: { input_tokens: 50, output_tokens: 10 },
          },
        },
        state,
      ),
    ).toEqual([]);
    expect(
      parseLine(
        {
          type: "assistant",
          timestamp: "2026-06-01T09:00:03.000Z",
          message: {
            id: "zero",
            role: "assistant",
            model: "qfmodel",
            usage: { input_tokens: 0, output_tokens: 0 },
          },
        },
        state,
      ),
    ).toEqual([]);
    expect(state.model).toBe("qfmodel");

    const compact = parseLine(
      {
        type: "system",
        subtype: "compact_boundary",
        timestamp: "2026-06-01T09:05:00.000Z",
        uuid: "compact-1",
        sessionId: "session-1",
        compactUsage: {
          input_tokens: 1_000,
          cache_read_input_tokens: 200,
          cache_creation_input_tokens: 100,
          output_tokens: 50,
        },
      },
      state,
    );
    expect(compact).toEqual([
      {
        provider: "qodercn",
        timestampMs: Date.parse("2026-06-01T09:05:00.000Z"),
        model: "qfmodel",
        rateModel: "dashscope/qwen3.8-flash",
        sessionId: "session-1",
        totals: {
          uncachedInputTokens: 700,
          cachedInputTokens: 200,
          cacheCreationTokens: 100,
          outputTokens: 50,
          reasoningTokens: 0,
        },
        reportedCostUsd: null,
        speed: "standard",
        dedupeKey: JSON.stringify(["qodercn", "compact", "compact-1"]),
      },
    ]);
  });

  it("falls back to the tracked model and compact usage fields and identity variants", () => {
    const state = { model: "qmodel_latest" };
    const withoutMessageModel = parseLine(
      {
        type: "assistant",
        timestamp: "2026-06-01T10:00:00.000Z",
        sessionId: "session-2",
        message: {
          id: "message-2",
          usage: { request_id: "request-2", input_tokens: 20, output_tokens: 3 },
        },
      },
      state,
    );
    expect(withoutMessageModel[0]).toMatchObject({
      model: "qmodel_latest",
      rateModel: "dashscope/qwen4-max",
      dedupeKey: JSON.stringify(["qodercn", "message", "message-2"]),
    });

    const compactWithUsage = parseLine(
      {
        type: "system",
        subtype: "compact_boundary",
        timestamp: "2026-06-01T10:01:00.000Z",
        session_id: "session-2",
        modelRequestIds: ["request-a", "request-b"],
        usage: { input_tokens: 30, output_tokens: 4 },
      },
      state,
    );
    expect(compactWithUsage[0]).toMatchObject({
      model: "qmodel_latest",
      sessionId: "session-2",
      totals: { uncachedInputTokens: 30, outputTokens: 4 },
      dedupeKey: JSON.stringify(["qodercn", "compact", "requests", "request-a", "request-b"]),
    });

    const compactFallback = parseLine(
      {
        type: "system",
        subtype: "compact_boundary",
        timestamp: "2026-06-01T10:02:00.000Z",
        sessionId: "session-2",
        compactUsage: { input_tokens: 30, output_tokens: 4 },
      },
      state,
    );
    expect(compactFallback[0]?.dedupeKey).toBe(
      JSON.stringify([
        "qodercn",
        "compact",
        "session-2",
        Date.parse("2026-06-01T10:02:00.000Z"),
        "qmodel_latest",
      ]),
    );
  });

  it("deduplicates split assistant lines by message ID and supports projected records", () => {
    const state = { model: "" };
    const modelOnly = parseLine(
      {
        type: "assistant",
        timestamp: "2026-06-01T10:00:00.000Z",
        sessionId: "session-1",
        uuid: "uuid-1",
        message: { id: "message-1", role: "assistant", model: "qmodel_latest" },
      },
      state,
    );
    const projected = qoderCnUsageFormat.parseProjected(
      {
        type: "assistant",
        timestamp: "2026-06-01T10:00:00.000Z",
        sessionId: "session-1",
        uuid: "uuid-2",
        message: {
          id: "message-1",
          model: "qmodel_latest",
          usage: { input_tokens: 100, output_tokens: 10 },
        },
      },
      state,
    );
    const laterCopy = parseLine(
      {
        type: "assistant",
        timestamp: "2026-06-01T10:00:00.000Z",
        sessionId: "session-1",
        uuid: "uuid-3",
        message: {
          id: "message-1",
          model: "qmodel_latest",
          usage: { input_tokens: 100, output_tokens: 15 },
        },
      },
      state,
    );

    expect(modelOnly).toEqual([]);
    expect(projected).toHaveLength(1);
    expect(laterCopy).toHaveLength(1);
    expect(projected[0]?.dedupeKey).toBe(laterCopy[0]?.dedupeKey);
    expect(projected[0]?.totals.outputTokens).toBe(10);
    expect(laterCopy[0]?.totals.outputTokens).toBe(15);
    expect(qoderCnUsageFormat.sharedSessionsAcrossFiles).toBe(true);
    expect(qoderCnUsageFormat.state?.schema).toBeDefined();
    expect(qoderCnUsageFormat.parseLine("not-json", state)).toEqual([]);
  });

  it("resolves the selected model from runtime-config when assistant messages report auto", () => {
    const state = { model: "" };
    expect(
      parseLine(
        {
          type: "assistant",
          timestamp: "2026-06-01T10:00:00.000Z",
          message: {
            id: "unknown-auto",
            role: "assistant",
            model: "auto",
            usage: { input_tokens: 10, output_tokens: 2 },
          },
        },
        state,
      )[0]?.model,
    ).toBe("auto");

    expect(
      parseLine({ type: "runtime-config", sessionId: "session-1", model: "dfmodel" }, state),
    ).toEqual([]);
    expect(state.model).toBe("dfmodel");
    const records = parseLine(
      {
        type: "assistant",
        timestamp: "2026-06-01T10:00:01.000Z",
        session_id: "session-1",
        message: {
          id: "message-1",
          role: "assistant",
          model: "auto",
          usage: { request_id: "request-1", input_tokens: 100, output_tokens: 10 },
        },
      },
      state,
    );
    expect(records[0]).toMatchObject({
      model: "dfmodel",
      rateModel: "deepseek/deepseek-flash",
      dedupeKey: JSON.stringify(["qodercn", "message", "message-1"]),
    });
    expect(state.model).toBe("dfmodel");

    expect(
      parseLine({ type: "runtime-config", sessionId: "session-1", model: "auto" }, state),
    ).toEqual([]);
    const switched = parseLine(
      {
        type: "assistant",
        timestamp: "2026-06-01T10:00:02.000Z",
        session_id: "session-1",
        message: {
          id: "message-2",
          role: "assistant",
          model: "auto",
          usage: { input_tokens: 20, output_tokens: 3 },
        },
      },
      state,
    );
    expect(switched[0]?.model).toBe("auto");
    expect(switched[0]?.rateModel).toBeUndefined();
  });

  it("uses businessModelKey from user records for subagent transcripts without runtime-config", () => {
    const state = { model: "" };
    expect(
      parseLine(
        {
          type: "user",
          uuid: "user-1",
          message: { role: "user", content: "hello" },
          businessModelKey: "qfmodel",
          businessIdentity: { model_key: "qfmodel" },
        },
        state,
      ),
    ).toEqual([]);
    const records = parseLine(
      {
        type: "assistant",
        timestamp: "2026-06-01T10:00:00.000Z",
        message: {
          id: "message-1",
          role: "assistant",
          model: "auto",
          usage: { input_tokens: 50, output_tokens: 5 },
        },
      },
      state,
    );
    expect(records[0]).toMatchObject({
      model: "qfmodel",
      rateModel: "dashscope/qwen3.8-flash",
    });
  });

  it("maps Qoder model aliases to explicit API rate models and leaves generic aliases unpriced", () => {
    expect(qoderCnRateModel("qmodel_latest")).toBe("dashscope/qwen4-max");
    expect(qoderCnRateModel(" QMODEL_38MAX ")).toBe("dashscope/qwen3.8-max");
    expect(qoderCnRateModel("qfmodel")).toBe("dashscope/qwen3.8-flash");
    expect(qoderCnRateModel("dfmodel")).toBe("deepseek/deepseek-flash");
    expect(qoderCnRateModel("mmodel")).toBe("minimax/MiniMax-M3.1-Flash");
    expect(qoderCnRateModel("xmodel")).toBe("xiaomi_mimo/mimo-v2.6-pro");
    expect(qoderCnRateModel("auto")).toBe("auto");
    expect(qoderCnRateModel("fast")).toBe("fast");
    expect(qoderCnRateModel("unknown-model")).toBe("unknown-model");
  });
});

describe("Qoder CN usage directories", () => {
  it("parses config-dir arguments with the last occurrence winning", () => {
    expect(qoderCnCommandConfigDir([])).toBeUndefined();
    expect(qoderCnCommandConfigDir(["--config-dir"])).toBeUndefined();
    expect(qoderCnCommandConfigDir(["--config-dir", ""])).toBeUndefined();
    expect(qoderCnCommandConfigDir(["--config-dir", "/one", "--config-dir=/two"])).toBe("/two");
    expect(qoderCnCommandConfigDir(["--config-dir=/one", "--config-dir", "/two"])).toBe("/two");
  });

  it("resolves the projects directory from config args, environment, and home", () => {
    const resolve = (
      commandArgs: readonly string[],
      environment: NodeJS.ProcessEnv,
      options: {
        readonly hostHome?: string;
        readonly platform?: NodeJS.Platform;
        readonly path?: Pick<Path.Path, "join" | "resolve">;
      } = {},
    ) =>
      resolveQoderCnProjectsDirectory({
        config: { commandArgs },
        environment,
        hostHome: options.hostHome ?? "/host/home",
        platform: options.platform ?? "linux",
        path: options.path ?? NodePath.posix,
      });

    expect(resolve([], {})).toBe("/host/home/.qoder-cn/projects");
    expect(resolve([], { HOME: "/env/home" })).toBe("/env/home/.qoder-cn/projects");
    expect(resolve([], { HOME: "/env/home", QODERCN_CLI_HOME: "/opt/qoder" })).toBe(
      "/opt/qoder/.qoder-cn/projects",
    );
    expect(
      resolve([], {
        QODERCN_CLI_HOME: "/opt/qoder",
        QODERCN_CONFIG_DIR_NAME: ".custom-qoder",
      }),
    ).toBe("/opt/qoder/.custom-qoder/projects");
    expect(
      resolve([], {
        QODERCN_CLI_HOME: "/opt/qoder",
        QODERCN_CONFIG_DIR_NAME: "x".repeat(65),
      }),
    ).toBe("/opt/qoder/.qoder-cn/projects");
    expect(
      resolve(["--acp", "--config-dir", "/arg/a", "--config-dir=/arg/b"], {
        HOME: "/env/home",
        QODERCN_CONFIG_DIR: "/env/cfg",
      }),
    ).toBe("/arg/b/projects");
    expect(
      resolve(["--config-dir", "~/arg"], {
        HOME: "/env/home",
        QODERCN_CONFIG_DIR: "/env/cfg",
      }),
    ).toBe("/env/home/arg/projects");
    expect(resolve([], { HOME: "/env/home", QODERCN_CONFIG_DIR: "~/env-cfg" })).toBe(
      "/env/home/env-cfg/projects",
    );
    expect(resolve(["--config-dir", "~/arg"], { QODERCN_CONFIG_DIR: "/env/cfg" })).toBe(
      "/host/home/arg/projects",
    );
    expect(
      resolve(
        [],
        { USERPROFILE: "C:\\Users\\me", HOME: "/ignored" },
        {
          hostHome: "C:\\Host",
          platform: "win32",
          path: NodePath.win32,
        },
      ),
    ).toBe("C:\\Users\\me\\.qoder-cn\\projects");
  });

  it.effect("returns a transcript directory only for local Qoder CN instances", () =>
    Effect.gen(function* () {
      if (qoderCnUsageReader.kind !== "transcripts") {
        throw new Error("Expected a transcript usage reader");
      }
      const instance = (config: AcpRegistrySettings | undefined) => ({
        instanceId: ProviderInstanceId.make("qoder-cn-usage"),
        config,
        environment: { HOME: "/env/home" },
        configured: true,
      });
      const qoderConfig = decodeSettings({ source: "local", commandPath: "/opt/bin/qodercn" });

      expect(
        yield* qoderCnUsageReader.directories(instance(qoderConfig), {
          awaitRefresh: false,
        }),
      ).toEqual([{ dir: "/env/home/.qoder-cn/projects" }]);
      expect(
        yield* qoderCnUsageReader.directories(
          instance(decodeSettings({ source: "local", commandPath: "/opt/bin/qoder" })),
          { awaitRefresh: false },
        ),
      ).toEqual([]);
      expect(
        yield* qoderCnUsageReader.directories(instance(undefined), {
          awaitRefresh: false,
        }),
      ).toEqual([]);
    }).pipe(Effect.provide(Path.layer)),
  );
});

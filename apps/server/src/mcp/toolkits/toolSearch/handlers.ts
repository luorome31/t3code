import * as Effect from "effect/Effect";

import * as BotStore from "../../../bots/BotStore.ts";
import { botToolCapabilityForMcpTool, botToolDeniedReason } from "../../../bots/automation.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as McpToolExposure from "../../McpToolExposure.ts";
import { ToolSearchToolkit } from "./tools.ts";

export const layer = McpToolAccess.toLayer(
  ToolSearchToolkit,
  Effect.gen(function* () {
    const botStore = yield* Effect.serviceOption(BotStore.BotStore);
    return {
      tool_search: McpToolAccess.readsAsCaller(({ query }) =>
        Effect.gen(function* () {
          const { thread } = yield* McpInvocationContext.McpInvocationContext.pipe(
            Effect.flatMap((scope) =>
              McpInvocationContext.requireThreadScope(scope, "tool_search"),
            ),
          );
          const exposure = yield* McpToolExposure.McpToolExposure;
          const effective = yield* McpToolAccess.resolveCallerBotToolPolicy(
            botStore,
            thread.threadId,
          ).pipe(Effect.orElseSucceed(() => null));
          const allow =
            effective === null
              ? undefined
              : ({ name, readOnly }: { readonly name: string; readonly readOnly: boolean }) =>
                  botToolDeniedReason(effective, {
                    toolName: name,
                    capability: botToolCapabilityForMcpTool(name),
                    write: !readOnly,
                  }) === null;
          return { tools: yield* exposure.search(thread.providerSessionId, query, allow) };
        }),
      ),
    };
  }),
);

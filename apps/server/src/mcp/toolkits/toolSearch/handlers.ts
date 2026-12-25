import * as Effect from "effect/Effect";

import * as BotStore from "../../../bots/BotStore.ts";
import { isMcpToolVisibleForBotContext } from "../../../bots/automation.ts";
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
          const scope = yield* McpInvocationContext.McpInvocationContext.pipe(
            Effect.flatMap((current) =>
              McpInvocationContext.requireThreadScope(current, "tool_search"),
            ),
          );
          const exposure = yield* McpToolExposure.McpToolExposure;
          const caller = yield* McpToolAccess.resolveCallerBotAccess(botStore, scope);
          const botsEnabled = scope.botsEnabled !== false;
          const allow = ({
            name,
            readOnly,
          }: {
            readonly name: string;
            readonly readOnly: boolean;
          }) =>
            isMcpToolVisibleForBotContext({
              toolName: name,
              readOnly,
              botsEnabled,
              caller,
            });
          return yield* exposure.search(scope.thread.providerSessionId, query, {
            mode: scope.toolExposure,
            allow,
          });
        }),
      ),
    };
  }),
);

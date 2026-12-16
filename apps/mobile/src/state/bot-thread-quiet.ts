import { quietBotThreadIds } from "@t3tools/client-runtime/bots";
import type { EnvironmentId } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult, Atom } from "effect/reactivity";

import { serverEnvironment } from "./server";

const quietBotThreadsAtom = Atom.family((key: string) =>
  Atom.make((get) =>
    key === ""
      ? []
      : (key.split("\n") as EnvironmentId[]).map((environmentId) => ({
          environmentId,
          result: get(serverEnvironment.botsLive({ environmentId, input: {} })),
        })),
  ).pipe(Atom.withLabel(`mobile:quiet-bot-threads:${key}`)),
);

/** Scoped thread keys for automated bot threads, which stay quiet unless they need attention. */
export function useQuietBotThreadKeys(
  environmentIds: ReadonlyArray<EnvironmentId>,
): ReadonlySet<string> {
  const key = [...new Set(environmentIds)].sort().join("\n");
  const entries = useAtomValue(quietBotThreadsAtom(key));
  const keys = new Set<string>();
  for (const { environmentId, result } of entries) {
    if (!AsyncResult.isSuccess(result)) continue;
    for (const threadId of quietBotThreadIds(result.value.threads)) {
      keys.add(`${environmentId}:${threadId}`);
    }
  }
  return keys;
}

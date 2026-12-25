import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { isBotError } from "@t3tools/contracts";

import { mSource } from "gt-react";
import type { MessageResolver } from "../../i18n/messages";

export function botActionErrorText(cause: unknown, resolve: MessageResolver = mSource): string {
  if (cause instanceof Error) {
    return thrownErrorMessage(cause, resolve) ?? cause.message;
  }
  return String(cause);
}

export function isBotRevisionConflictError(cause: unknown): boolean {
  return isBotError(cause) && cause.reason === "revision_conflict";
}

/** Pairs each item with a content-derived key that stays unique when values repeat. */
export function botKeyedEntries<T>(
  items: ReadonlyArray<T>,
  keyOf: (item: T) => string,
): ReadonlyArray<{ readonly key: string; readonly item: T; readonly index: number }> {
  const seen = new Map<string, number>();
  return items.map((item, index) => {
    const base = keyOf(item);
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return { key: count === 1 ? base : `${base}#${count}`, item, index };
  });
}

import type { ProviderInstanceId } from "@t3tools/contracts";
import { sortByPreferredOrder } from "@t3tools/shared/Array";
import {
  providerModelKey,
  sortModelsForProviderInstance,
  sortProviderModelItems as sortProviderModelItemsBase,
  type ModelSlugItem,
  type ProviderModelItem,
} from "@t3tools/client-runtime/model-ordering";

export { providerModelKey, sortModelsForProviderInstance };
export type { ModelSlugItem, ProviderModelItem };

export function sortProviderModelItems<T extends ProviderModelItem>(
  items: ReadonlyArray<T>,
  options?: {
    readonly favoriteModelKeys?: ReadonlySet<string> | ReadonlyArray<string>;
    readonly groupFavorites?: boolean;
    readonly instanceOrder?: ReadonlyArray<ProviderInstanceId>;
    readonly favoriteModelOrder?: ReadonlyArray<string>;
  },
): T[] {
  const sorted = sortProviderModelItemsBase(items, {
    ...(options?.favoriteModelKeys !== undefined
      ? { favoriteModelKeys: options.favoriteModelKeys }
      : {}),
    ...(options?.groupFavorites !== undefined ? { groupFavorites: options.groupFavorites } : {}),
    ...(options?.instanceOrder !== undefined ? { instanceOrder: options.instanceOrder } : {}),
  });
  return sortByPreferredOrder(sorted, options?.favoriteModelOrder ?? [], (item) =>
    providerModelKey(item.instanceId, item.slug),
  );
}

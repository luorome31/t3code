import { createFileRoute, Navigate } from "@tanstack/react-router";

import { botGroupsSearchFromUrl, buildBotGroupHomeRouteParams } from "../botRoutes";
import { BotGroupsPage } from "../components/bots/BotGroupsPage";

function BotGroupsIndexRoute() {
  const search = Route.useSearch();
  if (search.environmentId && search.groupId) {
    return (
      <Navigate
        to="/bots/groups/$environmentId/$groupId"
        params={buildBotGroupHomeRouteParams(search.environmentId, search.groupId)}
        search={search.itemId ? { tab: "home", itemId: search.itemId } : {}}
        replace
      />
    );
  }
  return <BotGroupsPage />;
}

export const Route = createFileRoute("/_chat/bots/groups/")({
  validateSearch: botGroupsSearchFromUrl,
  component: BotGroupsIndexRoute,
});

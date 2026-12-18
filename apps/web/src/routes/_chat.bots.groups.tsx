import { createFileRoute } from "@tanstack/react-router";

import { botGroupsSearchFromUrl } from "../botRoutes";
import { BotGroupsPage } from "../components/bots/BotGroupsPage";

export const Route = createFileRoute("/_chat/bots/groups")({
  validateSearch: botGroupsSearchFromUrl,
  component: BotGroupsPage,
});

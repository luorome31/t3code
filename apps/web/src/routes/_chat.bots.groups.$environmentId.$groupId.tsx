import { createFileRoute } from "@tanstack/react-router";

import { botGroupHomeSearchFromUrl } from "../botRoutes";
import { BotGroupHomePage } from "../components/bots/BotGroupHomePage";

export const Route = createFileRoute("/_chat/bots/groups/$environmentId/$groupId")({
  validateSearch: botGroupHomeSearchFromUrl,
  component: BotGroupHomePage,
});

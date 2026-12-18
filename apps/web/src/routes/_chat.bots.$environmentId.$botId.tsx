import { createFileRoute } from "@tanstack/react-router";

import { botHomeSearchFromUrl } from "../botRoutes";
import { BotHomePage } from "../components/bots/BotHomePage";

export const Route = createFileRoute("/_chat/bots/$environmentId/$botId")({
  validateSearch: botHomeSearchFromUrl,
  component: BotHomePage,
});

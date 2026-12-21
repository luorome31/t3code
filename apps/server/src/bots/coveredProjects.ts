import type { Bot, ProjectId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ProjectService from "../project/ProjectService.ts";
import type { BotContextCoveredProject } from "./context.ts";

export const resolveCoveredProjects = Effect.fn("bots.resolveCoveredProjects")(function* (
  bot: Pick<Bot, "homeProjectId" | "managedProjectIds" | "allProjects">,
): Effect.fn.Return<
  ReadonlyArray<BotContextCoveredProject>,
  ProjectService.ProjectServiceError,
  ProjectService.ProjectService | Path.Path
> {
  const projects = yield* ProjectService.ProjectService;
  const path = yield* Path.Path;
  const orderedIds: Array<ProjectId> = [];
  const seen = new Set<ProjectId>();
  const addProjectId = (projectId: ProjectId) => {
    if (seen.has(projectId)) return;
    seen.add(projectId);
    orderedIds.push(projectId);
  };
  addProjectId(bot.homeProjectId);
  if (bot.allProjects === true) {
    const allShells = yield* projects.listShells();
    for (const shell of allShells) {
      addProjectId(shell.id);
    }
  }
  for (const managedProjectId of bot.managedProjectIds ?? []) {
    addProjectId(managedProjectId);
  }
  const resolved: Array<BotContextCoveredProject> = [];
  for (const projectId of orderedIds) {
    const loadedProject = yield* projects.getById(projectId);
    if (Option.isNone(loadedProject) || loadedProject.value.deletedAt !== null) continue;
    const label =
      loadedProject.value.title?.trim() ||
      path.basename(loadedProject.value.workspaceRoot) ||
      projectId;
    resolved.push({
      id: projectId,
      label,
      isHome: projectId === bot.homeProjectId,
    });
  }
  return resolved;
});

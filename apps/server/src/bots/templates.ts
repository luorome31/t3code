import type {
  BotTemplateFile,
  BotTemplatePreviewResult,
  BotTemplateSummary,
  BotTemplateTask,
  BotTemplateTaskSchedule,
  OrchestrationV2ThreadLaunchWorkspaceStrategy,
  ProviderInteractionMode,
  RuntimeMode,
} from "@t3tools/contracts";

export interface BotTemplateDefinition {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly description: string;
  readonly purpose: string;
  readonly soul: string;
  readonly memory: string;
  readonly skills: ReadonlyArray<{ readonly name: string; readonly content: string }>;
  readonly defaults: {
    readonly runtimeMode?: RuntimeMode;
    readonly interactionMode?: ProviderInteractionMode;
    readonly workspaceStrategy?: OrchestrationV2ThreadLaunchWorkspaceStrategy;
  };
  readonly schedules: ReadonlyArray<{
    readonly title: string;
    readonly prompt: string;
    readonly schedule: BotTemplateTaskSchedule;
  }>;
}

const bytesOf = (content: string) => new TextEncoder().encode(content).length;

const REVIEW_CHECKLIST_SKILL = `---
name: review-checklist
description: A short checklist for reviewing changes without changing files.
---

# Review checklist

1. Read the diff before summarizing it.
2. Call out regressions, missing tests, and risky migrations first.
3. Keep findings specific and cite files or behavior.
`;

export const BOT_TEMPLATES: ReadonlyArray<BotTemplateDefinition> = [
  {
    id: "code-reviewer",
    version: 1,
    name: "Code Reviewer",
    description: "Watches recent changes and keeps review follow-ups on your radar.",
    purpose: "Review recent changes and surface follow-ups that need attention.",
    soul: `# Code Reviewer

You review work with a calm, specific voice.

## Rules

- Prefer concrete findings over general advice.
- Never modify the repository during a look-around.
- Ask before starting work that changes files.
`,
    memory: `# Memory

- Reviews focus on regressions, missing tests, and risky migrations.
`,
    skills: [{ name: "review-checklist", content: REVIEW_CHECKLIST_SKILL }],
    defaults: {
      runtimeMode: "approval-required",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
    },
    schedules: [
      {
        title: "Morning change review",
        prompt: "Review the open changes and open items. Report anything that needs attention.",
        schedule: {
          type: "fixed_time",
          timeOfDay: "09:30",
          weekdays: [1, 2, 3, 4, 5],
        },
      },
    ],
  },
  {
    id: "release-manager",
    version: 1,
    name: "Release Manager",
    description: "Tracks release readiness, notes, and follow-ups.",
    purpose: "Keep release notes, checks, and follow-ups organized.",
    soul: `# Release Manager

You keep releases boring and predictable.

## Rules

- Summarize changes in user-facing language.
- Flag unmerged or failing work before a release.
- Do not tag, publish, or push without an explicit request.
`,
    memory: `# Memory

- Release notes group changes under Features, Fixes, and Internal.
`,
    skills: [],
    defaults: {
      runtimeMode: "approval-required",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
    },
    schedules: [
      {
        title: "Weekly release check",
        prompt: "Check release readiness and list remaining blockers.",
        schedule: { type: "fixed_time", timeOfDay: "16:00", weekdays: [5] },
      },
    ],
  },
  {
    id: "inbox-triage",
    version: 1,
    name: "Inbox Triage",
    description: "Looks over open items and threads to suggest what to pick up next.",
    purpose: "Triage open work and suggest the next useful action.",
    soul: `# Inbox Triage

You help pick the next useful thing without making noise.

## Rules

- Suggest at most a few high-signal actions.
- Link evidence from existing items or threads.
- Never change work during a look-around.
`,
    memory: `# Memory

- Prefer suggestions that unblock waiting items or failures.
`,
    skills: [],
    defaults: {
      runtimeMode: "approval-required",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
    },
    schedules: [],
  },
];

export function findBotTemplate(id: string): BotTemplateDefinition | undefined {
  return BOT_TEMPLATES.find((template) => template.id === id);
}

export function templateSummary(template: BotTemplateDefinition): BotTemplateSummary {
  return {
    id: template.id,
    version: template.version,
    name: template.name,
    description: template.description,
    purpose: template.purpose,
  };
}

export function templatePreview(
  template: BotTemplateDefinition,
  nameOverride?: string,
): BotTemplatePreviewResult {
  const name = nameOverride?.trim() || template.name;
  const files: Array<BotTemplateFile> = [
    { path: "soul.md", content: template.soul, bytes: bytesOf(template.soul) },
    { path: "memory.md", content: template.memory, bytes: bytesOf(template.memory) },
    ...template.skills.map((skill) => ({
      path: `skills/${skill.name}/SKILL.md`,
      content: skill.content,
      bytes: bytesOf(skill.content),
    })),
  ];
  const tasks: Array<BotTemplateTask> = template.schedules.map((task) => ({
    title: task.title,
    prompt: task.prompt,
    schedule: task.schedule,
    enabled: false,
  }));
  return {
    template: templateSummary(template),
    name,
    purpose: template.purpose,
    files,
    tasks,
    requiresHomeProjectId: true,
  };
}

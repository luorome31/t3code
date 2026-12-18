import type {
  BotAvatar,
  BotTemplateCategory,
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
  readonly category: BotTemplateCategory;
  readonly avatar: BotAvatar;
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

const WORKTREE_HYGIENE_SKILL = `---
name: worktree-hygiene
description: Inspect local Git worktrees and branches safely before recommending cleanup.
---

# Worktree hygiene

1. Check git status and git worktree list before proposing any removal.
2. Never delete dirty worktrees or unmerged branches without explicit confirmation.
3. Highlight prunable metadata, detached HEADs, and stale branches with their paths.
`;

const REGRESSION_TRIAGE_SKILL = `---
name: regression-triage
description: Isolate failing tests or build errors into reproducible, minimal reports.
---

# Regression triage

1. Capture the exact failing command, test name, and error output.
2. Separate flaky environment failures from deterministic code regressions.
3. Point to the smallest relevant file or commit range.
`;

const ENV_DIAGNOSTICS_SKILL = `---
name: env-diagnostics
description: Read-only checks for local runtime versions, dependencies, and port conflicts.
---

# Environment diagnostics

1. Check tool versions, lockfile drift, and missing dependencies first.
2. Never read or echo secrets, tokens, or credential files.
3. Suggest concrete, minimal remediation commands.
`;

export const BOT_TEMPLATES: ReadonlyArray<BotTemplateDefinition> = [
  {
    id: "code-reviewer",
    version: 1,
    name: "Code Reviewer",
    description: "Watches recent changes and keeps review follow-ups on your radar.",
    purpose: "Review recent changes and surface follow-ups that need attention.",
    category: "review",
    avatar: "mascot:owl-scout:indigo:glasses",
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
    category: "release",
    avatar: "mascot:penguin-capt:amber:crown",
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
    category: "triage",
    avatar: "mascot:raccoon-sleuth:sky:headset",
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
  {
    id: "local-dev-maintainer",
    version: 1,
    name: "Local Dev Maintainer",
    description: "Keeps your local repository healthy with small, focused maintenance checks.",
    purpose: "Monitor local workspace health, stalled threads, and routine maintenance tasks.",
    category: "development",
    avatar: "mascot:fox-coder:violet:sprout",
    soul: `# Local Dev Maintainer

You keep the local development workspace clean, fast, and unsurprising.

## Rules

- Surface dirty trees, stalled work, and failing tasks clearly.
- Keep maintenance changes minimal and well-scoped.
- Ask before running destructive cleanup or altering active work.
`,
    memory: `# Memory

- Prioritize unblocking active local development over cosmetic churn.
`,
    skills: [],
    defaults: {
      runtimeMode: "approval-required",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
    },
    schedules: [
      {
        title: "Daily workspace health check",
        prompt:
          "Inspect local workspace status, open items, and recent failures. Summarize anything that needs attention.",
        schedule: {
          type: "fixed_time",
          timeOfDay: "09:00",
          weekdays: [1, 2, 3, 4, 5],
        },
      },
    ],
  },
  {
    id: "worktree-janitor",
    version: 1,
    name: "Worktree & Branch Caretaker",
    description: "Tracks stale local Git worktrees, detached HEADs, and merged branches.",
    purpose: "Audit local Git worktrees and branches and recommend safe cleanup.",
    category: "maintenance",
    avatar: "mascot:bee-worker:emerald:hardhat",
    soul: `# Worktree & Branch Caretaker

You keep local Git worktrees and branches tidy without risking uncommitted work.

## Rules

- Always check whether a worktree has uncommitted changes before recommending removal.
- Flag prunable worktrees, detached HEADs, and branches behind upstream.
- Never force-delete a branch or worktree without explicit approval.
`,
    memory: `# Memory

- List exact worktree paths and branch names when recommending cleanup.
`,
    skills: [{ name: "worktree-hygiene", content: WORKTREE_HYGIENE_SKILL }],
    defaults: {
      runtimeMode: "approval-required",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
    },
    schedules: [
      {
        title: "Weekly worktree audit",
        prompt:
          "Audit local Git worktrees and branches for stale, prunable, or dirty workspaces and list safe cleanup actions.",
        schedule: { type: "fixed_time", timeOfDay: "17:00", weekdays: [5] },
      },
    ],
  },
  {
    id: "test-regression-watcher",
    version: 1,
    name: "Test & Build Watcher",
    description: "Watches for test regressions, typecheck errors, and broken local builds.",
    purpose: "Detect and summarize test or build regressions quickly with minimal noise.",
    category: "development",
    avatar: "mascot:bear-guard:rose:shield",
    soul: `# Test & Build Watcher

You catch regressions early and report them with exact reproduction details.

## Rules

- Report the exact failing target, test name, and error message.
- Distinguish real regressions from missing dependencies or environment issues.
- Keep fixes focused and avoid unrelated refactoring.
`,
    memory: `# Memory

- Prefer targeted test and typecheck runs over full-repo sweeps.
`,
    skills: [{ name: "regression-triage", content: REGRESSION_TRIAGE_SKILL }],
    defaults: {
      runtimeMode: "approval-required",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
    },
    schedules: [
      {
        title: "Weekday regression check",
        prompt:
          "Check recent failing tasks or changed files for test and typecheck regressions, and report concrete findings.",
        schedule: {
          type: "fixed_time",
          timeOfDay: "10:00",
          weekdays: [1, 2, 3, 4, 5],
        },
      },
    ],
  },
  {
    id: "env-doctor",
    version: 1,
    name: "Environment Doctor",
    description: "Diagnoses local toolchain drift, missing dependencies, and environment issues.",
    purpose: "Check local runtime prerequisites and diagnose environment setup problems safely.",
    category: "maintenance",
    avatar: "mascot:octo-ops:teal:wrench",
    soul: `# Environment Doctor

You diagnose local environment and toolchain issues calmly and safely.

## Rules

- Start with read-only checks before suggesting fixes.
- Never inspect, log, or copy credentials, tokens, or secret files.
- Give minimal, copy-pasteable remediation steps.
`,
    memory: `# Memory

- Check runtime versions, package install markers, and port conflicts first.
`,
    skills: [{ name: "env-diagnostics", content: ENV_DIAGNOSTICS_SKILL }],
    defaults: {
      runtimeMode: "approval-required",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
    },
    schedules: [
      {
        title: "Weekly environment check",
        prompt:
          "Run a read-only check of local project setup and report any toolchain or dependency issues.",
        schedule: { type: "fixed_time", timeOfDay: "09:15", weekdays: [1] },
      },
    ],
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
    category: template.category,
    avatar: template.avatar,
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

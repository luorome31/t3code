import {
  BOT_IMPORT_MAX_FILE_BYTES,
  BOT_IMPORT_MAX_FILES,
  BOT_IMPORT_MAX_TOTAL_BYTES,
  BOT_MEMORY_MAX_CHARS,
  BOT_SKILL_FILE_MAX_BYTES,
  BOT_SKILL_FILE_MAX_CHARS,
  BOT_SKILL_MAX_SKILLS,
  BOT_SOUL_MAX_CHARS,
  BotError,
  BotTemplateTaskSchedule,
  type BotImportEntryAction,
  type BotImportFileKind,
  type BotImportLayout,
  type BotImportPlan,
  type BotImportPlannedFile,
  type BotImportPlannedTask,
  type BotImportSkippedEntry,
} from "@t3tools/contracts";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { isValidBotSkillName, parseBotSkillFile } from "./skills.ts";

const decodeSchedule = Schema.decodeUnknownOption(BotTemplateTaskSchedule);
const decodeJsonUnknown = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

const SUPPORTED_TEXT_EXTENSIONS = [".md", ".txt"];
const SUPPORTED_JSON_EXTENSIONS = [".json"];
const SECRET_SEGMENT_PATTERN =
  /(?:^|[._-])(?:key|keys|login|logins|token|tokens|secret|secrets|credential|credentials|auth|cookie|cookies|session|sessions|password|passwd|oauth|browser|chrome|chromium|firefox|profile|profiles)(?:[._-]|$)/i;
const SECRET_EXTENSIONS = [".pem", ".key", ".p12", ".pfx", ".crt", ".cer", ".env"];
const SKIPPED_DIRECTORIES = new Set([
  ".git",
  "node_modules",
  "keys",
  "key",
  "login",
  "logins",
  "secrets",
  "tokens",
  "sessions",
  "cookies",
  "browser",
  "browser-profiles",
  "profiles",
  "auth",
  "credentials",
  ".ssh",
]);

const failedImport = (cause?: unknown) =>
  new BotError({ reason: "import_failed", ...(cause === undefined ? {} : { cause }) });

function isSkippedCredentialPath(relativePath: string): boolean {
  const segments = relativePath.split("/").filter(Boolean);
  if (segments.some((segment) => SKIPPED_DIRECTORIES.has(segment.toLowerCase()))) return true;
  if (segments.some((segment) => SECRET_SEGMENT_PATTERN.test(segment))) return true;
  if (segments.some((segment) => segment.startsWith(".env"))) return true;
  const base = segments.at(-1)?.toLowerCase() ?? "";
  if (base === "id_rsa" || base === "id_ed25519" || base.startsWith("id_ecdsa")) return true;
  return SECRET_EXTENSIONS.some((extension) => base.endsWith(extension));
}

const extensionOf = (name: string) => {
  const index = name.lastIndexOf(".");
  return index <= 0 ? "" : name.slice(index).toLowerCase();
};

const sanitizeSkillSlug = (value: string) => {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[._-]+|[._-]+$/g, "")
    .slice(0, 64);
  return slug.length > 0 && /^[a-z0-9]/.test(slug) ? slug : null;
};

const uniqueSlug = (base: string, used: Set<string>) => {
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  for (let suffix = 2; suffix < 100; suffix += 1) {
    const candidate = `${base}-${suffix}`;
    if (!used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
  }
  return `${base}-${used.size}`;
};

interface ScanState {
  readonly files: Array<BotImportPlannedFile>;
  readonly skipped: Array<BotImportSkippedEntry>;
  readonly warnings: Array<string>;
  readonly usedSkillNames: Set<string>;
  totalBytes: number;
}

const bytesOf = (content: string) => new TextEncoder().encode(content).length;

const destinationSkipReason = (
  kind: BotImportFileKind,
  targetPath: string,
  content: string,
): string | null => {
  if (content.includes("\u0000")) return "invalid_content";
  if (kind === "soul" && Array.from(content).length > BOT_SOUL_MAX_CHARS) {
    return "too_large_for_bot_home";
  }
  if (kind === "memory" && Array.from(content).length > BOT_MEMORY_MAX_CHARS) {
    return "too_large_for_bot_home";
  }
  if (kind === "skill") {
    const name = targetPath.split("/")[1];
    if (name === undefined || !isValidBotSkillName(name)) return "invalid_skill_name";
    if (bytesOf(content) > BOT_SKILL_FILE_MAX_BYTES || content.length > BOT_SKILL_FILE_MAX_CHARS) {
      return "skill_too_large";
    }
    if (parseBotSkillFile(name, content).malformed) return "invalid_skill";
  }
  return null;
};

const readContainedText = Effect.fn("BotImport.readContainedText")(function* (
  root: string,
  relativePath: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const fullPath = path.join(root, ...relativePath.split("/"));
  const realPath = yield* fs
    .realPath(fullPath)
    .pipe(Effect.mapError((cause) => failedImport(cause)));
  if (realPath !== fullPath) return null;
  return yield* fs.readFileString(fullPath).pipe(Effect.mapError((cause) => failedImport(cause)));
});

const skip = (state: ScanState, sourcePath: string, reason: string) => {
  if (state.skipped.length < BOT_IMPORT_MAX_FILES) {
    state.skipped.push({ sourcePath, reason });
  }
};

const readCandidateText = Effect.fn("BotImport.readCandidateText")(function* (
  state: ScanState,
  root: string,
  relativePath: string,
  kind: BotImportFileKind,
  targetPath: string,
  options?: { readonly maxBytes?: number },
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (isSkippedCredentialPath(relativePath)) {
    skip(state, relativePath, "credential_file_skipped");
    return;
  }
  if (state.files.length >= BOT_IMPORT_MAX_FILES) {
    state.warnings.push(
      `Stopped after ${BOT_IMPORT_MAX_FILES} files; the rest were not inspected.`,
    );
    return;
  }
  const fullPath = path.join(root, ...relativePath.split("/"));
  const info = yield* fs.lstat(fullPath).pipe(Effect.mapError((cause) => failedImport(cause)));
  if (info.type === "SymbolicLink") {
    skip(state, relativePath, "symlink_skipped");
    return;
  }
  if (info.type !== "File") {
    skip(state, relativePath, "not_a_file");
    return;
  }
  const maxBytes = Math.min(
    options?.maxBytes ?? BOT_IMPORT_MAX_FILE_BYTES,
    BOT_IMPORT_MAX_FILE_BYTES,
  );
  if (Number(info.size) > maxBytes) {
    skip(state, relativePath, "file_too_large");
    return;
  }
  if (state.totalBytes + Number(info.size) > BOT_IMPORT_MAX_TOTAL_BYTES) {
    state.warnings.push(
      `Stopped at ${BOT_IMPORT_MAX_TOTAL_BYTES} total bytes; some files were not inspected.`,
    );
    return;
  }
  const content = yield* readContainedText(root, relativePath);
  if (content === null) {
    skip(state, relativePath, "symlink_skipped");
    return;
  }
  const destinationIssue = destinationSkipReason(kind, targetPath, content);
  if (destinationIssue !== null) {
    skip(state, relativePath, destinationIssue);
    return;
  }
  state.totalBytes += bytesOf(content);
  state.files.push({
    kind,
    sourcePath: relativePath,
    targetPath,
    content,
    bytes: bytesOf(content),
  });
});

const parseScheduleTask = (
  raw: unknown,
): {
  readonly title: string;
  readonly prompt: string;
  readonly schedule: BotTemplateTaskSchedule;
} | null => {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const titleCandidate = record.title ?? record.name;
  const promptCandidate = record.prompt ?? record.instruction ?? record.message;
  if (typeof titleCandidate !== "string" || typeof promptCandidate !== "string") return null;
  const title = titleCandidate.trim().slice(0, 200);
  const prompt = promptCandidate.trim().slice(0, 20_000);
  if (title.length === 0 || prompt.length === 0) return null;

  const scheduleInput =
    record.schedule !== null &&
    typeof record.schedule === "object" &&
    !Array.isArray(record.schedule)
      ? record.schedule
      : record;
  const decoded = decodeSchedule(scheduleInput);
  if (decoded._tag === "Some") {
    return { title, prompt, schedule: decoded.value };
  }
  // Common shorthand: everyHours / everyMs at the task root.
  const everyMs =
    typeof record.everyMs === "number"
      ? record.everyMs
      : typeof record.everyHours === "number"
        ? record.everyHours * 60 * 60 * 1_000
        : typeof record.everyMinutes === "number"
          ? record.everyMinutes * 60 * 1_000
          : undefined;
  if (everyMs !== undefined && Number.isInteger(everyMs) && everyMs > 0) {
    return { title, prompt, schedule: { type: "interval", everyMs } };
  }
  if (typeof record.timeOfDay === "string") {
    const timeDecoded = decodeSchedule({
      type: "fixed_time",
      timeOfDay: record.timeOfDay,
      ...(Array.isArray(record.weekdays) ? { weekdays: record.weekdays } : {}),
    });
    if (timeDecoded._tag === "Some") return { title, prompt, schedule: timeDecoded.value };
  }
  return null;
};

const readScheduleFile = Effect.fn("BotImport.readScheduleFile")(function* (
  state: ScanState,
  tasks: Array<BotImportPlannedTask>,
  root: string,
  relativePath: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (isSkippedCredentialPath(relativePath)) {
    skip(state, relativePath, "credential_file_skipped");
    return;
  }
  const fullPath = path.join(root, ...relativePath.split("/"));
  const info = yield* fs.lstat(fullPath).pipe(Effect.mapError((cause) => failedImport(cause)));
  if (info.type === "SymbolicLink") {
    skip(state, relativePath, "symlink_skipped");
    return;
  }
  if (info.type !== "File" || Number(info.size) > BOT_IMPORT_MAX_FILE_BYTES) {
    skip(state, relativePath, info.type === "File" ? "file_too_large" : "not_a_file");
    return;
  }
  if (state.totalBytes + Number(info.size) > BOT_IMPORT_MAX_TOTAL_BYTES) {
    state.warnings.push("Stopped at the total import size limit before schedules were read.");
    return;
  }
  const text = yield* readContainedText(root, relativePath);
  if (text === null) {
    skip(state, relativePath, "symlink_skipped");
    return;
  }
  state.totalBytes += bytesOf(text);
  const parsed = decodeJsonUnknown(text);
  if (parsed._tag === "None") {
    state.warnings.push(`Skipped schedule file ${relativePath}: invalid JSON.`);
    return;
  }
  const raw = parsed.value;
  const list = Array.isArray(raw)
    ? raw
    : raw !== null && typeof raw === "object"
      ? ((raw as { tasks?: unknown; schedules?: unknown }).tasks ??
        (raw as { schedules?: unknown }).schedules)
      : undefined;
  if (!Array.isArray(list)) {
    state.warnings.push(`Skipped schedule file ${relativePath}: expected a list of tasks.`);
    return;
  }
  for (const item of list) {
    const task = parseScheduleTask(item);
    if (task === null) {
      state.warnings.push(`Skipped one entry in ${relativePath}: unsupported schedule shape.`);
      continue;
    }
    tasks.push(task);
  }
});

const listDirectory = Effect.fn("BotImport.listDirectory")(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.readDirectory(directory).pipe(
    Effect.map((entries) =>
      entries.filter(
        (entry) => entry.length > 0 && !entry.includes("/") && entry !== ".." && entry !== ".",
      ),
    ),
    Effect.map((entries) => entries.toSorted()),
    Effect.mapError((cause) => failedImport(cause)),
  );
});

const inspectSkills = Effect.fn("BotImport.inspectSkills")(function* (
  state: ScanState,
  root: string,
  skillsDir: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const entries = yield* listDirectory(skillsDir);
  for (const entry of entries) {
    if (state.usedSkillNames.size >= BOT_SKILL_MAX_SKILLS) {
      skip(state, `skills/${entry}`, "skill_limit_reached");
      continue;
    }
    if (isSkippedCredentialPath(`skills/${entry}`)) {
      skip(state, `skills/${entry}`, "credential_file_skipped");
      continue;
    }
    const entryPath = path.join(skillsDir, entry);
    const info = yield* fs.lstat(entryPath).pipe(Effect.mapError((cause) => failedImport(cause)));
    if (info.type === "SymbolicLink") {
      skip(state, `skills/${entry}`, "symlink_skipped");
      continue;
    }
    if (info.type === "File") {
      const extension = extensionOf(entry);
      if (!SUPPORTED_TEXT_EXTENSIONS.includes(extension)) {
        skip(state, `skills/${entry}`, "unsupported_file_type");
        continue;
      }
      const base = entry.slice(0, entry.length - extension.length);
      const slug = sanitizeSkillSlug(base);
      if (slug === null) {
        skip(state, `skills/${entry}`, "invalid_skill_name");
        continue;
      }
      const name = uniqueSlug(slug, state.usedSkillNames);
      yield* readCandidateText(state, root, `skills/${entry}`, "skill", `skills/${name}/SKILL.md`);
      continue;
    }
    if (info.type !== "Directory") {
      skip(state, `skills/${entry}`, "not_a_file");
      continue;
    }
    const children = yield* listDirectory(entryPath);
    const supported = children.filter((child) => {
      const extension = extensionOf(child);
      return (
        SUPPORTED_TEXT_EXTENSIONS.includes(extension) &&
        !isSkippedCredentialPath(`skills/${entry}/${child}`)
      );
    });
    const skillFile = supported.find((child) => child.toLowerCase() === "skill.md");
    const chosen = skillFile ?? (supported.length === 1 ? supported[0] : undefined);
    if (chosen === undefined) {
      skip(
        state,
        `skills/${entry}`,
        supported.length === 0 ? "no_supported_skill_file" : "ambiguous_skill_folder",
      );
      continue;
    }
    const slug = sanitizeSkillSlug(entry);
    if (slug === null) {
      skip(state, `skills/${entry}`, "invalid_skill_name");
      continue;
    }
    const name = uniqueSlug(slug, state.usedSkillNames);
    yield* readCandidateText(
      state,
      root,
      `skills/${entry}/${chosen}`,
      "skill",
      `skills/${name}/SKILL.md`,
    );
  }
});

const canonicalPlan = (input: {
  readonly layout: BotImportLayout;
  readonly files: ReadonlyArray<BotImportPlannedFile>;
  readonly tasks: ReadonlyArray<BotImportPlannedTask>;
  readonly skipped: ReadonlyArray<BotImportSkippedEntry>;
}) => {
  const ordered = [...input.files].toSorted((left, right) =>
    left.targetPath.localeCompare(right.targetPath),
  );
  return JSON.stringify({
    layout: input.layout,
    files: ordered,
    tasks: input.tasks,
    skipped: input.skipped,
  });
};

const inspectBotImportPlan = Effect.fn("BotImport.inspect")(function* (inputPath: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;

  const resolved = path.resolve(inputPath);
  const rootInfo = yield* fs.lstat(resolved).pipe(Effect.mapError((cause) => failedImport(cause)));
  if (rootInfo.type !== "Directory" && rootInfo.type !== "SymbolicLink") {
    return yield* failedImport(new Error("The import path is not a directory."));
  }
  const root = yield* fs.realPath(resolved).pipe(Effect.mapError((cause) => failedImport(cause)));
  const realRootInfo = yield* fs.stat(root).pipe(Effect.mapError((cause) => failedImport(cause)));
  if (realRootInfo.type !== "Directory") {
    return yield* failedImport(new Error("The import path is not a directory."));
  }

  const state: ScanState = {
    files: [],
    skipped: [],
    warnings: [],
    usedSkillNames: new Set(),
    totalBytes: 0,
  };
  const tasks: Array<BotImportPlannedTask> = [];

  const rootEntries = yield* listDirectory(root);
  const lowerEntries = new Map(rootEntries.map((entry) => [entry.toLowerCase(), entry]));

  const firstMatch = (candidates: ReadonlyArray<string>) => {
    for (const candidate of candidates) {
      const entry = lowerEntries.get(candidate);
      if (entry !== undefined) return entry;
    }
    return undefined;
  };

  const soulFile = firstMatch([
    "soul.md",
    "persona.md",
    "personality.md",
    "identity.md",
    "character.md",
  ]);
  const memoryFile = firstMatch([
    "memory.md",
    "memories.md",
    "notes.md",
    "memory.txt",
    "notes.txt",
  ]);
  const memoryDir = firstMatch(["memory", "memories", "notes"]);
  const skillsEntry = lowerEntries.get("skills");

  let layout: BotImportLayout = "generic";
  if (
    rootEntries.includes("SOUL.md") ||
    rootEntries.includes("MEMORY.md") ||
    rootEntries.includes("IDENTITY.md")
  ) {
    layout = "openclaw";
  } else if (
    lowerEntries.has("persona.md") ||
    (memoryDir !== undefined &&
      (yield* fs.stat(path.join(root, memoryDir)).pipe(
        Effect.map((info) => info.type === "Directory"),
        Effect.orElseSucceed(() => false),
      )))
  ) {
    layout = "hermes";
  } else if (
    rootEntries.includes("soul.md") ||
    rootEntries.includes("memory.md") ||
    skillsEntry !== undefined ||
    lowerEntries.has("schedules.json")
  ) {
    layout = "orca";
  }

  if (soulFile !== undefined) {
    yield* readCandidateText(state, root, soulFile, "soul", "soul.md");
  }
  if (memoryFile !== undefined) {
    yield* readCandidateText(state, root, memoryFile, "memory", "memory.md");
  }
  if (memoryDir !== undefined) {
    const memoryDirPath = path.join(root, memoryDir);
    const memoryDirInfo = yield* fs
      .lstat(memoryDirPath)
      .pipe(Effect.mapError((cause) => failedImport(cause)));
    if (memoryDirInfo.type === "SymbolicLink") {
      skip(state, memoryDir, "symlink_skipped");
    } else if (memoryDirInfo.type === "Directory") {
      const parts: Array<string> = [];
      for (const entry of yield* listDirectory(memoryDirPath)) {
        const relative = `${memoryDir}/${entry}`;
        if (isSkippedCredentialPath(relative)) {
          skip(state, relative, "credential_file_skipped");
          continue;
        }
        const extension = extensionOf(entry);
        if (!SUPPORTED_TEXT_EXTENSIONS.includes(extension)) continue;
        const fullPath = path.join(memoryDirPath, entry);
        const info = yield* fs
          .lstat(fullPath)
          .pipe(Effect.mapError((cause) => failedImport(cause)));
        if (info.type === "SymbolicLink") {
          skip(state, relative, "symlink_skipped");
          continue;
        }
        if (info.type !== "File" || Number(info.size) > BOT_IMPORT_MAX_FILE_BYTES) {
          skip(state, relative, info.type === "File" ? "file_too_large" : "not_a_file");
          continue;
        }
        if (state.totalBytes + Number(info.size) > BOT_IMPORT_MAX_TOTAL_BYTES) {
          state.warnings.push("Stopped at the total import size limit while reading memory notes.");
          break;
        }
        const content = yield* readContainedText(root, relative);
        if (content === null) {
          skip(state, relative, "symlink_skipped");
          continue;
        }
        state.totalBytes += bytesOf(content);
        parts.push(content.trimEnd());
      }
      if (parts.length > 0 && memoryFile === undefined) {
        const content = `${parts.join("\n\n")}\n`;
        const destinationIssue = destinationSkipReason("memory", "memory.md", content);
        if (bytesOf(content) > BOT_IMPORT_MAX_FILE_BYTES || destinationIssue !== null) {
          state.warnings.push(
            `Combined ${memoryDir} notes were skipped: ${destinationIssue ?? "file_too_large"}.`,
          );
        } else {
          state.files.push({
            kind: "memory",
            sourcePath: `${memoryDir}/`,
            targetPath: "memory.md",
            content,
            bytes: bytesOf(content),
          });
        }
      }
    } else {
      skip(state, memoryDir, "not_a_file");
    }
  }

  if (skillsEntry !== undefined) {
    const skillsPath = path.join(root, skillsEntry);
    const skillsInfo = yield* fs
      .lstat(skillsPath)
      .pipe(Effect.mapError((cause) => failedImport(cause)));
    if (skillsInfo.type === "SymbolicLink") {
      skip(state, skillsEntry, "symlink_skipped");
    } else if (skillsInfo.type === "Directory") {
      yield* inspectSkills(state, root, skillsPath);
    } else {
      skip(state, skillsEntry, "not_a_file");
    }
  }

  const scheduleFiles = new Set<string>();
  for (const candidate of [
    "schedules.json",
    "automations.json",
    "tasks.json",
    "scheduled-tasks.json",
  ]) {
    const entry = lowerEntries.get(candidate);
    if (entry !== undefined) scheduleFiles.add(entry);
  }
  const schedulesDir = lowerEntries.get("schedules");
  if (schedulesDir !== undefined) {
    const schedulesPath = path.join(root, schedulesDir);
    const info = yield* fs
      .lstat(schedulesPath)
      .pipe(Effect.mapError((cause) => failedImport(cause)));
    if (info.type === "SymbolicLink") {
      skip(state, schedulesDir, "symlink_skipped");
    } else if (info.type === "Directory") {
      for (const entry of yield* listDirectory(schedulesPath)) {
        if (SUPPORTED_JSON_EXTENSIONS.includes(extensionOf(entry))) {
          scheduleFiles.add(`${schedulesDir}/${entry}`);
        }
      }
    }
  }
  for (const relative of [...scheduleFiles].toSorted()) {
    yield* readScheduleFile(state, tasks, root, relative);
  }

  // Note unrecognized root entries without listing noisy hidden files.
  for (const entry of rootEntries) {
    if (entry.startsWith(".")) continue;
    if (
      entry === soulFile ||
      entry === memoryFile ||
      entry === memoryDir ||
      entry === skillsEntry ||
      entry === schedulesDir
    )
      continue;
    if (scheduleFiles.has(entry)) continue;
    if (isSkippedCredentialPath(entry)) {
      skip(state, entry, "credential_file_skipped");
    }
  }

  const canonical = canonicalPlan({
    layout,
    files: state.files,
    tasks,
    skipped: state.skipped,
  });
  const planHash = yield* digest
    .digestHex(Digest.sha256, new TextEncoder().encode(canonical))
    .pipe(Effect.mapError((cause) => failedImport(cause)));

  return {
    sourcePath: inputPath,
    layout,
    files: state.files,
    tasks,
    skipped: state.skipped,
    warnings: state.warnings,
    planHash,
    untrusted: true,
    requiresConfirmation: true,
  } satisfies BotImportPlan;
});

export const normalizeImportTaskTitle = (title: string): string => {
  const normalized = title.trim().toLowerCase().replace(/\s+/g, " ");
  return normalized.length > 0 ? normalized : "task";
};

export const assignImportTaskKeys = (
  tasks: ReadonlyArray<BotImportPlannedTask>,
): ReadonlyArray<{ readonly taskKey: string; readonly task: BotImportPlannedTask }> => {
  const counts = new Map<string, number>();
  return tasks.map((task) => {
    const base = normalizeImportTaskTitle(task.title);
    const seen = (counts.get(base) ?? 0) + 1;
    counts.set(base, seen);
    return {
      taskKey: seen === 1 ? base : `${base}#${seen}`,
      task,
    };
  });
};

const canonicalImportSchedule = (schedule: unknown): unknown => {
  if (schedule === null || typeof schedule !== "object" || Array.isArray(schedule)) {
    return schedule;
  }
  const record = schedule as Record<string, unknown>;
  if (record.type === "interval") {
    return { type: "interval", everyMs: record.everyMs };
  }
  if (record.type === "fixed_time") {
    return {
      type: "fixed_time",
      timeOfDay: record.timeOfDay,
      weekdays: Array.isArray(record.weekdays)
        ? [...record.weekdays].toSorted((left, right) => Number(left) - Number(right))
        : null,
    };
  }
  return schedule;
};

export const canonicalImportTaskPayload = (task: {
  readonly title: string;
  readonly prompt: string;
  readonly schedule: unknown;
  readonly enabled: boolean;
}): string =>
  JSON.stringify({
    title: task.title.trim(),
    prompt: task.prompt.trim(),
    enabled: task.enabled,
    schedule: canonicalImportSchedule(task.schedule),
  });

export const classifyImportEntry = (input: {
  readonly incomingHash: string;
  readonly existingHash?: string;
  readonly lastImportedHash?: string;
}): { readonly action: BotImportEntryAction; readonly userModified: boolean } => {
  if (input.existingHash === undefined) {
    return { action: "add", userModified: false };
  }
  if (input.existingHash === input.incomingHash) {
    return { action: "unchanged", userModified: false };
  }
  if (input.lastImportedHash !== undefined && input.existingHash === input.lastImportedHash) {
    return { action: "update", userModified: false };
  }
  return { action: "conflict", userModified: true };
};

export const inspectBotImport = inspectBotImportPlan;

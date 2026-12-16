import { BOT_SKILL_NAME_MAX_CHARS } from "@t3tools/contracts";
import { parse as parseYamlDocument } from "yaml";

const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

export interface ParsedBotSkill {
  readonly name: string;
  readonly description?: string;
  readonly malformed: boolean;
}

export function isValidBotSkillName(name: string): boolean {
  return (
    name.length > 0 &&
    name.length <= BOT_SKILL_NAME_MAX_CHARS &&
    /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)
  );
}

export function effectiveBotSkillName(
  folderName: string,
  frontmatterName: string | undefined,
): string {
  const candidate = frontmatterName?.trim();
  if (candidate !== undefined && candidate.length > 0) {
    if (isValidBotSkillName(candidate)) return candidate;
    return folderName;
  }
  return folderName;
}

/** Parses the SKILL.md YAML frontmatter used by T3 skill discovery. */
export function parseBotSkillFile(folderName: string, contents: string): ParsedBotSkill {
  const match = FRONTMATTER_PATTERN.exec(contents);
  if (!match) return { name: folderName, malformed: false };
  let parsed: unknown;
  try {
    parsed = parseYamlDocument(match[1] ?? "");
  } catch {
    return { name: folderName, malformed: true };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { name: folderName, malformed: true };
  }
  const record = parsed as Record<string, unknown>;
  const rawName = typeof record.name === "string" ? record.name.trim() : undefined;
  const rawDescription =
    typeof record.description === "string" ? record.description.trim() : undefined;
  const name = effectiveBotSkillName(folderName, rawName);
  return {
    name,
    ...(rawDescription === undefined || rawDescription.length === 0
      ? {}
      : { description: rawDescription.slice(0, 1_000) }),
    malformed: false,
  };
}

/** A skill written under a safe folder name is always addressed by the folder name. */
export function botSkillFolderName(name: string, contents: string): string {
  const parsed = parseBotSkillFile(name, contents);
  return isValidBotSkillName(parsed.name) ? parsed.name : name;
}

export function botSkillRelativePath(name: string): string {
  return `skills/${name}/SKILL.md`;
}

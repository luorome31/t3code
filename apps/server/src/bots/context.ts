import { PROVIDER_SEND_TURN_MAX_INPUT_CHARS, type BotContextSnapshot } from "@t3tools/contracts";

const TRUNCATED_MARKER = "[… bot context truncated]";

export interface FormattedBotContext {
  readonly text: string;
  readonly truncated: boolean;
}

const sliceWithin = (text: string, maxLength: number) => {
  if (text.length <= maxLength) return text;
  let end = Math.max(0, maxLength);
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return text.slice(0, end);
};

const render = (
  snapshot: BotContextSnapshot,
  soulContent: string,
  memoryContent: string,
  userText: string,
) => {
  const soul = soulContent.trim().length === 0 ? "(empty)" : soulContent;
  const memory = memoryContent.trim().length === 0 ? "(empty)" : memoryContent;
  const skills = snapshot.skills;
  const skillLines =
    skills === undefined || skills.entries.length === 0
      ? []
      : [
          "",
          `## Skills (revision ${skills.revision})`,
          ...skills.entries.map(
            (entry) =>
              `- ${entry.name}${entry.description === undefined ? "" : `: ${entry.description}`}`,
          ),
        ];
  return [
    "# Bot Context",
    "",
    `Name: ${snapshot.name}`,
    `Purpose: ${snapshot.purpose.trim().length === 0 ? "(none)" : snapshot.purpose}`,
    "",
    `## Soul (soul.md, revision ${snapshot.soul.revision})`,
    soul,
    "",
    `## Memory (memory.md, revision ${snapshot.memory.revision})`,
    memory,
    ...skillLines,
    "",
    "This persistent Bot context belongs to the bot, not to the repository. Use `bot_memory_append` to save durable facts to memory.",
    "",
    "## User message",
    userText,
  ].join("\n");
};

const keptContent = (source: string, keepLength: number) => {
  if (source.length === 0 || keepLength >= source.length) return source;
  const kept = sliceWithin(source, keepLength);
  return kept.length === 0 ? TRUNCATED_MARKER : `${kept}\n${TRUNCATED_MARKER}`;
};

const largestFit = (maxKeep: number, fits: (keepLength: number) => boolean): number | null => {
  if (!fits(0)) return null;
  let low = 0;
  let high = Math.max(0, maxKeep);
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (fits(mid)) low = mid;
    else high = mid - 1;
  }
  return low;
};

/**
 * Formats bot context plus the user message within the provider input limit.
 * When it overflows, memory is trimmed first, then soul, keeping a clear marker.
 * Returns null when the message itself leaves no room for the bot context frame.
 */
export function formatBotContextWithinLimit(
  snapshot: BotContextSnapshot,
  userText: string,
  maxChars = PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
): FormattedBotContext | null {
  const full = render(snapshot, snapshot.soul.content, snapshot.memory.content, userText);
  if (full.length <= maxChars) return { text: full, truncated: false };

  const soulSource = snapshot.soul.content;
  const memorySource = snapshot.memory.content;
  const renderWith = (soulKeep: number, memoryKeep: number) =>
    render(
      snapshot,
      keptContent(soulSource, soulKeep),
      keptContent(memorySource, memoryKeep),
      userText,
    );

  if (memorySource.length > 0) {
    const memoryKeep = largestFit(
      Math.max(0, memorySource.length - TRUNCATED_MARKER.length),
      (keep) => renderWith(soulSource.length, keep).length <= maxChars,
    );
    if (memoryKeep !== null) {
      return {
        text: renderWith(soulSource.length, memoryKeep),
        truncated: true,
      };
    }
  }

  const soulKeep = largestFit(
    Math.max(0, soulSource.length - TRUNCATED_MARKER.length),
    (keep) =>
      renderWith(keep, memorySource.length > 0 ? 0 : memorySource.length).length <= maxChars,
  );
  if (soulKeep === null) return null;
  return {
    text: renderWith(soulKeep, memorySource.length > 0 ? 0 : memorySource.length),
    truncated: true,
  };
}

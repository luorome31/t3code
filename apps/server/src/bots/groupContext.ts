import type {
  Bot,
  BotFollowUpPolicy,
  BotGroup,
  BotGroupMember,
  BotGroupRoom,
  BotId,
} from "@t3tools/contracts";

export interface BotGroupRoomPromptInput {
  readonly group: BotGroup;
  readonly room: BotGroupRoom;
  readonly members: ReadonlyArray<BotGroupMember>;
  readonly senderLabel: string;
  readonly text: string;
}

export function formatBotGroupRoomPrompt(input: BotGroupRoomPromptInput): string {
  const members =
    input.members.length === 0
      ? "(none)"
      : input.members
          .map((member) =>
            member.slug
              ? `@${member.name} / @${member.slug} (${member.botId})`
              : `@${member.name} (${member.botId})`,
          )
          .join(", ");
  return [
    "# Bot Group Room",
    "",
    `Group: ${input.group.name} (${input.group.id})`,
    `Room: ${input.room.name} (${input.room.id})`,
    `Members: ${members}`,
    `Sender: ${input.senderLabel}`,
    `To mention another member in this room, write @name or @slug in your reply, or call bot_group_mention with roomId "${input.room.id}" and mentionBotIds.`,
    "",
    "## Room message",
    input.text,
  ].join("\n");
}

export interface BotGroupTaskPromptInput {
  readonly groupId: string;
  readonly groupName: string;
  readonly roomId?: string | undefined;
  readonly roomName?: string | undefined;
  readonly text: string;
}

export function formatBotGroupTaskPrompt(input: BotGroupTaskPromptInput): string {
  const lines = [
    "# Bot Group Context",
    "",
    `Group: ${input.groupName} (${input.groupId})`,
    ...(input.roomId === undefined
      ? []
      : [`Room: ${input.roomName ?? input.roomId} (${input.roomId})`]),
    ...(input.roomId === undefined
      ? []
      : [
          `To mention another member in this room, call bot_group_mention with roomId "${input.roomId}" and mentionBotIds.`,
        ]),
    "",
    "## Automation task",
    input.text,
  ];
  return lines.join("\n");
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const ALL_MENTION_PATTERN = /(^|[^A-Za-z0-9_.-])@(?:all|everyone)(?![A-Za-z0-9_.-])/i;

export function parseBotGroupAllMention(text: string): boolean {
  return ALL_MENTION_PATTERN.test(text);
}

export function parseBotGroupMentions(
  text: string,
  members: ReadonlyArray<BotGroupMember>,
): ReadonlyArray<BotId> {
  const tokens: Array<{ readonly botId: BotId; readonly token: string }> = [];
  for (const member of members) {
    const name = member.name.trim();
    if (name.length > 0) {
      tokens.push({ botId: member.botId, token: name });
    }
    const slug = member.slug?.trim();
    if (slug && slug.length > 0 && slug.toLowerCase() !== name.toLowerCase()) {
      tokens.push({ botId: member.botId, token: slug });
    }
  }
  tokens.sort((left, right) => right.token.length - left.token.length);
  const matched: Array<{
    readonly botId: BotId;
    readonly start: number;
    readonly end: number;
  }> = [];
  for (const entry of tokens) {
    const pattern = new RegExp(
      `(^|[^A-Za-z0-9_.-])@${escapeRegExp(entry.token)}(?![A-Za-z0-9_.-])`,
      "gi",
    );
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
      const start = match.index + match[1]!.length;
      const end = start + 1 + entry.token.length;
      if (matched.some((existing) => start < existing.end && end > existing.start)) continue;
      matched.push({ botId: entry.botId, start, end });
    }
  }
  const ids = new Set(matched.map((entry) => entry.botId));
  return members.map((member) => member.botId).filter((botId) => ids.has(botId));
}

export function resolveBotGroupFollowUpPolicy(
  room: Pick<BotGroupRoom, "settings">,
  group: Pick<BotGroup, "settings">,
  bot: Pick<Bot, "followUpPolicy">,
): BotFollowUpPolicy {
  return (
    room.settings.followUpPolicy ?? group.settings.followUpPolicy ?? bot.followUpPolicy ?? "steer"
  );
}

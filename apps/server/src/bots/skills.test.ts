import { assert, it } from "@effect/vitest";

import { isValidBotSkillName, parseBotSkillFile } from "./skills.ts";

it("parses T3 skill frontmatter and falls back to the folder name", () => {
  const parsed = parseBotSkillFile(
    "folder-name",
    "---\nname: review-checklist\ndescription: Review changes carefully\n---\n\n# Checklist\n",
  );
  assert.equal(parsed.malformed, false);
  assert.equal(parsed.name, "review-checklist");
  assert.equal(parsed.description, "Review changes carefully");

  const plain = parseBotSkillFile("plain-skill", "# Just markdown\n");
  assert.equal(plain.malformed, false);
  assert.equal(plain.name, "plain-skill");
  assert.isUndefined(plain.description);

  assert.isTrue(parseBotSkillFile("broken", "---\nname: [unterminated\n---\nbody").malformed);
});

it("validates skill names as path-safe slugs", () => {
  assert.isTrue(isValidBotSkillName("review-checklist"));
  assert.isTrue(isValidBotSkillName("skill.v2_1"));
  assert.isFalse(isValidBotSkillName("../escape"));
  assert.isFalse(isValidBotSkillName("nested/path"));
  assert.isFalse(isValidBotSkillName(".hidden"));
  assert.isFalse(isValidBotSkillName("with space"));
  assert.isFalse(isValidBotSkillName(""));
});

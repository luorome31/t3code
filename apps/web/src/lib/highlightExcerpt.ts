import { mSource, msg } from "gt-react";

import type { MarkdownFileHighlightExcerpt } from "~/highlightStore";

export function formatMarkdownFileHighlightExcerpt(excerpt: MarkdownFileHighlightExcerpt): string {
  const quote = excerpt.text
    .split(/\r?\n/)
    .map((line) => `> ${line}`)
    .join("\n");
  const attribution = `From \`${excerpt.relativePath}\`:\n\n${quote}`;
  return excerpt.comment === undefined
    ? attribution
    : `${attribution}\n\n${mSource(msg`Note: ${excerpt.comment}`)}`;
}

export function formatMarkdownFileHighlightExcerpts(
  excerpts: readonly MarkdownFileHighlightExcerpt[],
): string {
  return excerpts.map(formatMarkdownFileHighlightExcerpt).join("\n\n");
}

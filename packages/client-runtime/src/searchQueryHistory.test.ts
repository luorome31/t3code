import { describe, expect, it } from "vite-plus/test";

import { readSearchQueryHistory, rememberSearchQuery } from "./searchQueryHistory.ts";

describe("rememberSearchQuery", () => {
  it("trims, deduplicates and keeps the newest ten queries", () => {
    expect(rememberSearchQuery(["old", "next"], "  next  ")).toEqual(["next", "old"]);
    const queries = rememberSearchQuery(
      Array.from({ length: 10 }, (_, index) => `query-${index}`),
      "newest",
    );
    expect(queries).toHaveLength(10);
    expect(queries[0]).toBe("newest");
    expect(queries.at(-1)).toBe("query-8");
  });

  it("keeps the history unchanged for blank queries", () => {
    const history = ["one"];
    expect(rememberSearchQuery(history, "   ")).toBe(history);
  });
});

describe("readSearchQueryHistory", () => {
  it("sanitizes stored values", () => {
    expect(readSearchQueryHistory(["  one  ", "one", 3, "", "two"])).toEqual(["one", "two"]);
    expect(readSearchQueryHistory("not-an-array")).toEqual([]);
  });
});

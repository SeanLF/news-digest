import { describe, expect, it } from "vitest";
import type { Article } from "../../contracts/article.ts";
import { parseArticleId } from "../../contracts/ids.ts";
import { articleFiles } from "./articles.ts";
import { clustersOnePerLine, selectFiles } from "./select.ts";

const article: Article = {
  id: parseArticleId("A1"),
  sourceId: "bbc",
  ninjs: {
    uri: "urn:digest:A1",
    altIds: [{ role: "digest-article-id", value: "A1" }],
    headlines: [{ role: "main", value: "One" }],
    descriptions: [{ role: "summary", value: "Summary one" }],
    firstCreated: "2026-01-01",
  },
};

describe("selectFiles", () => {
  it("puts one cluster per line in clusters.json while parsing to the stored object in the same order", () => {
    const stored = {
      clusters: [
        { story: "First story", article_ids: ["A1", "A2"] },
        { story: "Second, story", article_ids: ["A3"] },
        { story: "Third story", article_ids: ["A4", "A5", "A6"] },
      ],
    };
    const files = selectFiles(
      new Map<string, string>([
        ["clusters.json", JSON.stringify(stored, null, 2)],
        ["recap.txt", "see https://example.org/x"],
      ]),
    );
    const text = files.find(([name]) => name === "clusters.json")![1];
    expect(text.split("\n")).toHaveLength(5);
    expect(JSON.parse(text)).toEqual(stored);
    expect(clustersOnePerLine(JSON.stringify(stored, null, 2))).toBe(text);
  });
  it("leaves the default articleFiles CSV byte-identical and drops published only when columns exclude it", () => {
    expect(articleFiles([article]).get("articles_1.csv")).toBe(
      "article_id,source_id,title,published,summary\nA1,bbc,One,2026-01-01,Summary one\n",
    );
    expect(articleFiles([article], ["article_id", "source_id", "title", "summary"]).get("articles_1.csv")).toBe(
      "article_id,source_id,title,summary\nA1,bbc,One,Summary one\n",
    );
  });
});

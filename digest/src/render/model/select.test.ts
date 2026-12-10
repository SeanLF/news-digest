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
  it("puts one cluster per line with cluster_id C1..Cn first, parsing to the stored clusters in the same order", () => {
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
    const parsed = JSON.parse(text) as { clusters: Record<string, unknown>[] };
    expect(parsed.clusters.map((c) => Object.keys(c)[0])).toEqual(["cluster_id", "cluster_id", "cluster_id"]);
    expect(parsed.clusters.map((c) => c.cluster_id)).toEqual(["C1", "C2", "C3"]);
    expect(parsed.clusters.map(({ cluster_id: _id, ...rest }) => rest)).toEqual(stored.clusters);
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

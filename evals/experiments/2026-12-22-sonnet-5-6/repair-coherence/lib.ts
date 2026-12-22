import { readFileSync, writeFileSync } from "node:fs";
import { parse } from "../../../../digest/node_modules/csv-parse/dist/esm/sync.js";
import { citedFiles, isCorpusFile } from "../../../../digest/src/activities/cited.ts";
import { storyIdOf } from "../../../../digest/src/contracts/plan.ts";
import { coherenceFiles } from "../../../../digest/src/render/model/coherence.ts";

export const HERE = new URL("./", import.meta.url).pathname;
export type Story = Record<string, any> & { story_id: string; sources: { article_id: string }[] };
export interface RunData {
  files: [string, string][];
  stories: Story[];
}

export const jsonl = (name: string): any[] =>
  readFileSync(HERE + name, "utf8")
    .split("\n")
    .map((l) => l.replace(/^\x01|\x01$/g, ""))
    .filter(Boolean)
    .map((l) => JSON.parse(l));

export function loadRuns(): Map<number, RunData> {
  const runs = new Map<number, RunData>();
  for (const { run, name, content } of jsonl("data.jsonl")) {
    const r = runs.get(run) ?? { files: [], stories: [] };
    runs.set(run, r);
    if (isCorpusFile(name)) r.files.push([name, content]);
    if (name.startsWith("draft_s")) {
      const { plan, story } = JSON.parse(content);
      if (story) r.stories.push({ story_id: storyIdOf(plan), ...story });
    }
  }
  return runs;
}

// The rows and full text the checker is given for these ids, URLs scrubbed the same way.
export function articlesText(run: RunData, ids: string[]): string {
  const files = new Map(coherenceFiles("{}", citedFiles(run.files, new Set(ids))));
  const full = JSON.parse(files.get("article_fulltext.json") ?? "{}") as Record<string, { text?: string }>;
  const rows = parse(files.get("articles_1.csv")!, { columns: true }) as Record<string, string>[];
  const missing = ids.filter((id) => !rows.some((r) => r["article_id"] === id));
  if (missing.length) throw new Error(`cited articles not in the corpus: ${missing.join(", ")}`);
  return rows
    .map((r) => `### ${r["article_id"]} (${r["source_id"]}, ${r["published"]})\nTitle: ${r["title"]}\nSummary: ${r["summary"]}${full[r["article_id"]!]?.text ? `\nFull text: ${full[r["article_id"]!]!.text}` : ""}`)
    .join("\n\n");
}

// promptfoo renders vars as Nunjucks templates.
export const plain = (s: string): string => s.replace(/[{}]/g, "");
export const writeCases = (name: string, cases: unknown[]) => writeFileSync(HERE + name, JSON.stringify(cases, null, 1));
export const outputs = (paths: string[]) =>
  paths.flatMap((p) =>
    (JSON.parse(readFileSync(p, "utf8")).results.results as any[]).map((r) => {
      const o = r.response?.output;
      return { label: r.provider.label as string, vars: r.vars, cost: r.cost ?? 0, error: r.error, out: typeof o === "string" ? JSON.parse(o) : o };
    }),
  );

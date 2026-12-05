import { parse } from "csv-parse/sync";
import { stringify } from "csv-stringify/sync";
import { ARTICLE_HEADER } from "../prepare/prepare.js";
import type { ArtifactStore } from "../store/artifacts.js";

const ARTICLES = /^articles_(\d+)\.csv$/;
export const FULLTEXT = "article_fulltext.json";

type Story = { sources: { article_id: string }[] };

export function draftIds(draft: { must_know: Story[]; should_know: Story[] }): Set<string> {
  return new Set([...draft.must_know, ...draft.should_know].flatMap((s) => s.sources.map((x) => x.article_id)));
}

export async function citedCorpus(store: ArtifactStore, runId: number, ids: Set<string>): Promise<[string, string][]> {
  const names = await store.names(runId);
  const csvs = names
    .filter((n) => ARTICLES.test(n))
    .toSorted((a, b) => Number(ARTICLES.exec(a)![1]) - Number(ARTICLES.exec(b)![1]));
  const rows: Record<string, string>[] = [];
  for (const name of csvs)
    rows.push(
      ...parse<Record<string, string>>(await store.content(runId, name), {
        columns: true,
        skip_empty_lines: true,
        relax_column_count: true,
      }).filter((r) => ids.has(r["article_id"] ?? "")),
    );
  const out: [string, string][] = [
    ["articles_1.csv", stringify(rows, { header: true, columns: [...ARTICLE_HEADER], record_delimiter: "\n" })],
  ];
  if (names.includes(FULLTEXT)) {
    const all = JSON.parse(await store.content(runId, FULLTEXT)) as Record<string, unknown>;
    out.push([FULLTEXT, JSON.stringify(Object.fromEntries(Object.entries(all).filter(([k]) => ids.has(k))), null, 2)]);
  }
  return out;
}

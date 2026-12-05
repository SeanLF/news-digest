import { parse } from "csv-parse/sync";
import { stringify } from "csv-stringify/sync";
import { ARTICLE_HEADER } from "../prepare/prepare.ts";
import type { ArtifactStore } from "../store/artifacts.ts";

const ARTICLES = /^articles_(\d+)\.csv$/;
export const FULLTEXT = "article_fulltext.json";
export const isCorpusFile = (name: string): boolean => ARTICLES.test(name) || name === FULLTEXT;

type Story = { sources: { article_id: string }[] };

export function draftIds(draft: { must_know: Story[]; should_know: Story[] }): Set<string> {
  return new Set([...draft.must_know, ...draft.should_know].flatMap((s) => s.sources.map((x) => x.article_id)));
}

export function citedFiles(files: [string, string][], ids: Set<string>): [string, string][] {
  const csvs = files
    .filter(([n]) => ARTICLES.test(n))
    .toSorted(([a], [b]) => Number(ARTICLES.exec(a)![1]) - Number(ARTICLES.exec(b)![1]));
  const rows = csvs.flatMap(([, text]) =>
    parse<Record<string, string>>(text, { columns: true, skip_empty_lines: true, relax_column_count: true }).filter(
      (r) => ids.has(r["article_id"] ?? ""),
    ),
  );
  const out: [string, string][] = [
    ["articles_1.csv", stringify(rows, { header: true, columns: [...ARTICLE_HEADER], record_delimiter: "\n" })],
  ];
  const fulltext = files.find(([n]) => n === FULLTEXT)?.[1];
  if (fulltext !== undefined) {
    const all = JSON.parse(fulltext) as Record<string, unknown>;
    out.push([FULLTEXT, JSON.stringify(Object.fromEntries(Object.entries(all).filter(([k]) => ids.has(k))), null, 2)]);
  }
  return out;
}

export async function citedCorpus(store: ArtifactStore, runId: number, ids: Set<string>): Promise<[string, string][]> {
  const files: [string, string][] = [];
  for (const name of (await store.names(runId)).filter(isCorpusFile))
    files.push([name, await store.content(runId, name)]);
  return citedFiles(files, ids);
}

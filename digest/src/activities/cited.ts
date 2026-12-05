import { parse } from "csv-parse/sync";
import { stringify } from "csv-stringify/sync";
import { ARTICLE_HEADER } from "../contracts/article.ts";
import { articleRows, storedArticleCsvs } from "../render/model/articles.ts";
import { modelFulltext } from "../render/model/write.ts";
import type { ArtifactStore } from "../store/artifacts.ts";
import { loadCorpus } from "../store/corpus.ts";

const ARTICLES = /^articles_(\d+)\.csv$/;
export const FULLTEXT = "article_fulltext.json";
const CORPUS = "corpus.json";
export const isCorpusFile = (name: string): boolean => ARTICLES.test(name) || name === FULLTEXT || name === CORPUS;

type Story = { sources: { article_id: string }[] };

export function draftIds(draft: { must_know: Story[]; should_know: Story[] }): Set<string> {
  return new Set([...draft.must_know, ...draft.should_know].flatMap((s) => s.sources.map((x) => x.article_id)));
}

export function modelFiles(files: [string, string][]): [string, string][] {
  return [...storedArticleCsvs(Object.fromEntries(files)), ...files.filter(([n]) => n === FULLTEXT)];
}

export function citedFiles(files: [string, string][], ids: Set<string>): [string, string][] {
  const rows = storedArticleCsvs(Object.fromEntries(files)).flatMap(([, text]) =>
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
    out.push([
      FULLTEXT,
      JSON.stringify(
        modelFulltext(all, (k) => ids.has(k)),
        null,
        2,
      ),
    ]);
  }
  return out;
}

export async function citedCorpus(store: ArtifactStore, runId: number, ids: Set<string>): Promise<[string, string][]> {
  const corpus = await loadCorpus(store, runId);
  const rows = articleRows(corpus.filter((a) => ids.has(a.id)));
  const out: [string, string][] = [
    ["articles_1.csv", stringify(rows, { header: true, columns: [...ARTICLE_HEADER], record_delimiter: "\n" })],
  ];
  if ((await store.names(runId)).includes(FULLTEXT)) {
    const all = JSON.parse(await store.content(runId, FULLTEXT)) as Record<string, unknown>;
    out.push([
      FULLTEXT,
      JSON.stringify(
        modelFulltext(all, (k) => ids.has(k)),
        null,
        2,
      ),
    ]);
  }
  return out;
}

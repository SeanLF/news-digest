import type { GroundingReport } from "../gate/grounding.ts";
import { groundFiles } from "../gate/grounding-inputs.ts";
import { storedArticleCsvs } from "../render/model/articles.ts";
import { artifactIn } from "../store/artifacts.ts";
import type { Sql } from "../store/db.ts";

export async function groundRun(
  db: Sql,
  runId: number,
  names: ReadonlyMap<string, string>,
): Promise<GroundingReport | null> {
  const html = await artifactIn(db, runId, "digest.html");
  const selections = await artifactIn(db, runId, "selections.json");
  if (html === undefined || selections === undefined) return null;
  const stored = await db.all<{ name: string; content: string }>(
    "SELECT name, content FROM artifacts WHERE run_id=$1 AND status='current' AND (name = 'corpus.json' OR name ~ '^articles_[0-9]+\\.csv$')",
    [runId],
  );
  return groundFiles(
    {
      html,
      selections,
      csvs: storedArticleCsvs(Object.fromEntries(stored.map((r) => [r.name, r.content]))).map(([, text]) => text),
      fulltext: await artifactIn(db, runId, "article_fulltext.json"),
    },
    names,
  );
}

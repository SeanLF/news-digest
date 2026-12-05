import { ApplicationFailure } from "@temporalio/common";
import type { Selections } from "../render/render.ts";
import { webArchiveHtml } from "../render/web-archive.ts";
import type { ArtifactStore, Pointer } from "../store/artifacts.ts";
import { escapeHtml } from "../prepare/text.ts";
import { hasCorpus, loadCorpus } from "../store/corpus.ts";
import { openDb, type RowOf } from "../store/db.ts";
import { MARKDOWN_OUTPUT } from "./render.ts";
import type { Track } from "../telemetry.ts";
import { endAttempt, tellEnding } from "./run.ts";

export interface ShownRow {
  headline: string;
  tier: "must_know" | "should_know";
  source_id: string | null;
  source_title: string | null;
  cluster_id: string | null;
}

type Shown = { source_id?: unknown; original_title?: unknown };

export function shownHeadlines(selections: Selections, index: Record<string, Shown>): ShownRow[] {
  return (["must_know", "should_know"] as const).flatMap((tier) =>
    selections[tier].flatMap((item) =>
      item.sources.flatMap((src) => {
        const found: Shown | undefined = src.article_id
          ? Object.hasOwn(index, src.article_id)
            ? index[src.article_id]
            : undefined
          : src;
        if (!found) return [];
        return [
          {
            headline: item.headline ?? "",
            tier,
            source_id: typeof found.source_id === "string" ? found.source_id : null,
            source_title: typeof found.original_title === "string" ? found.original_title : null,
            cluster_id: item.cluster_id ?? null,
          },
        ];
      }),
    ),
  );
}

export interface RecordDeps {
  store: ArtifactStore;
  dbUrl: string;
  track?: Track;
}

export function recordActivities(deps: RecordDeps) {
  const { store } = deps;
  const db = () => openDb(deps.dbUrl);
  const selectionsOf = async (p: Pointer) => JSON.parse(await store.get(p)) as Selections;
  return {
    archiveRun: (_runId: number, _selections: Pointer, _clusters: Pointer): Promise<void> => Promise.resolve(),

    saveDigest: async (runId: number, html: Pointer, selections: Pointer): Promise<{ date: string }> => {
      const date = await store.runDate(runId);
      const web = webArchiveHtml(await store.get(html));
      const preheader = (await selectionsOf(selections)).preheader ?? "";
      const mdPtr = await store.find(runId, MARKDOWN_OUTPUT);
      const markdown = mdPtr ? await store.get(mdPtr) : null;
      await db().tx(async (t) => {
        const latest = await t.one<Pick<RowOf<"issues">, "revision" | "run_id" | "html" | "preheader">>(
          "SELECT revision, run_id, html, preheader FROM issues WHERE issue_date=$1 ORDER BY revision DESC LIMIT 1",
          [date],
        );
        const keep = preheader === "" && latest ? latest.preheader : preheader;
        if (latest && latest.run_id === runId && latest.html === web && latest.preheader === keep) return;
        await t.run(
          "INSERT INTO issues (issue_date, revision, run_id, html, preheader, markdown) VALUES ($1, $2, $3, $4, $5, $6)",
          [date, (latest?.revision ?? 0) + 1, runId, web, keep, markdown],
        );
      }, `issue ${date}`);
      return { date };
    },

    recordShownHeadlines: async (runId: number, selections: Pointer): Promise<{ rows: number }> => {
      if (!(await hasCorpus(store, runId)))
        throw ApplicationFailure.nonRetryable(
          `run ${runId} has no corpus to resolve its shown headlines`,
          "MissingInput",
        );
      const index = Object.fromEntries(
        (await loadCorpus(store, runId)).map((a) => [
          a.id,
          { source_id: a.sourceId, original_title: escapeHtml(a.ninjs.headlines[0]!.value) },
        ]),
      );
      const rows = shownHeadlines(await selectionsOf(selections), index);
      await db().tx(async (t) => {
        await t.run("DELETE FROM story_sources WHERE run_id=$1", [runId]);
        for (const r of rows)
          await t.run(
            "INSERT INTO story_sources (headline, tier, source_id, source_title, cluster_id, run_id) VALUES ($1, $2, $3, $4, $5, $6)",
            [r.headline, r.tier, r.source_id, r.source_title, r.cluster_id, runId],
          );
      }, `shown ${runId}`);
      return { rows: rows.length };
    },

    abortRun: async (runId: number, error: string): Promise<void> => {
      const closed = await db().tx(async (t) => {
        await t.run("UPDATE runs SET status='failed', error=$1 WHERE id=$2 AND status='running'", [error, runId]);
        return endAttempt(t, runId, "failed", error);
      });
      if (closed) await tellEnding(deps.track, db(), runId, { outcome: "failed", error }, "digest_run_failed");
    },
  };
}

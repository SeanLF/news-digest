import type { UsageRow } from "../store/usage.ts";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ApplicationFailure } from "@temporalio/common";
import {
  checkSelected,
  ModelSelectedSchema,
  modelSelectedJsonSchema,
  resolveModelSelected,
  SelectClustersSchema,
  SelectedSchema,
} from "../contracts/selected.ts";
import { articleFiles } from "../render/model/articles.ts";
import { SELECT_OPTIONAL, SELECT_REQUIRED, selectFiles } from "../render/model/select.ts";
import { inputMessage } from "../render/model/message.ts";
import { parseAgentSpec } from "../runner/prompt.ts";
import { stageInputKey } from "../runner/input-key.ts";
import { runStage, type SdkQuery } from "../runner/run-stage.ts";
import type { ArtifactStore, Pointer } from "../store/artifacts.ts";
import { loadCorpus } from "../store/corpus.ts";
import { reusable, storeOutput } from "../store/reuse.ts";
import { recordOperatorNote } from "./operator-note.ts";

export const SELECT_OUTPUT = "selected.json";

export interface SelectDeps {
  signal?: () => AbortSignal | undefined;
  store: ArtifactStore;
  agentsDir: string;
  query?: SdkQuery;
  heartbeat?: () => void;
  onUsage?: (row: UsageRow) => void | Promise<void>;
}

export function selectActivity(deps: SelectDeps) {
  return async (
    runId: number,
    _clusters: Pointer,
    _recap: Pointer,
    note?: string,
    input?: { force?: boolean },
  ): Promise<Pointer> => {
    const { store } = deps;
    const force = input?.force ?? false;
    const names = await store.names(runId);
    for (const r of SELECT_REQUIRED)
      if (!names.includes(r)) throw ApplicationFailure.nonRetryable(`run ${runId} has no ${r}`, "MissingInput");
    const stored = new Map<string, string>();
    for (const name of [...SELECT_REQUIRED, ...SELECT_OPTIONAL]) {
      const p = await store.find(runId, name);
      if (p) stored.set(name, await store.get(p));
    }
    const corpus = await loadCorpus(store, runId);
    for (const [name, csv] of articleFiles(corpus, ["article_id", "source_id", "title", "summary"]))
      stored.set(name, csv);
    const files = selectFiles(stored);
    const clusterArticles = SelectClustersSchema.parse(JSON.parse(stored.get("clusters.json") ?? "")).clusters;
    const spec = parseAgentSpec(readFileSync(join(deps.agentsDir, "select.md"), "utf8"));
    const today = await store.runDate(runId);
    const key = stageInputKey(spec, today, new Map(files), inputMessage("<input>", note));
    const reused = await reusable(
      store,
      runId,
      SELECT_OUTPUT,
      key,
      (text) => SelectedSchema.safeParse(JSON.parse(text)).success,
      force,
    );
    if (reused) return reused;
    const known = new Set(corpus.map((a) => a.id));
    const dir = mkdtempSync(join(tmpdir(), `select-${runId}-`));
    try {
      for (const [name, text] of files) writeFileSync(join(dir, name), text);
      await recordOperatorNote(store, runId, "select", note);
      const message = inputMessage(dir, note);
      deps.heartbeat?.();
      const selected = (structured: unknown) => {
        const parsed = ModelSelectedSchema.safeParse(structured);
        if (!parsed.success) throw new Error(`select for run ${runId}: output does not match the schema`);
        const resolved = resolveModelSelected(parsed.data, clusterArticles);
        const problems = checkSelected(resolved, known);
        if (problems.length) throw new Error(`select for run ${runId}: ${problems.join("; ")}`);
        return resolved;
      };
      const r = await runStage(
        spec,
        { userMessage: message, inputDir: dir },
        {
          today,
          runId,
          record: { onUsage: deps.onUsage, stage: "select", runId },
          accept: (out) => void selected(out.structured),
          outputSchema: modelSelectedJsonSchema(),
          ...(deps.query ? { query: deps.query } : {}),
          ...(deps.heartbeat ? { heartbeat: deps.heartbeat } : {}),
          ...(deps.signal?.() ? { signal: deps.signal()! } : {}),
        },
      );
      deps.heartbeat?.();
      const text = JSON.stringify(selected(r.structured), null, 2);
      return await storeOutput(store, runId, SELECT_OUTPUT, text, key, force);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

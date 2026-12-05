import type { UsageRow } from "../store/usage.ts";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ApplicationFailure } from "@temporalio/common";
import { parse } from "csv-parse/sync";
import { checkSelected, SelectedSchema, selectedJsonSchema } from "../contracts/selected.ts";
import { isArticleCsv, SELECT_OPTIONAL, SELECT_REQUIRED, selectFiles } from "../render/model/select.ts";
import { inputMessage } from "../render/model/message.ts";
import { parseAgentSpec } from "../runner/prompt.ts";
import { runStage, type SdkQuery } from "../runner/run-stage.ts";
import type { ArtifactStore, Pointer } from "../store/artifacts.ts";
import { recordOperatorNote } from "./operator-note.ts";

export const SELECT_OUTPUT = "selected.json";
const articleIds = (csv: string): string[] =>
  parse<Record<string, string>>(csv, { columns: true, skip_empty_lines: true, relax_column_count: true }).flatMap((r) =>
    r["article_id"] ? [r["article_id"]] : [],
  );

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
    const existing = await store.find(runId, SELECT_OUTPUT);
    if (existing && !force) {
      const parsed = SelectedSchema.safeParse(JSON.parse(await store.get(existing)));
      if (parsed.success) return existing;
      await store.quarantine(runId, SELECT_OUTPUT);
    }
    const names = await store.names(runId);
    for (const r of SELECT_REQUIRED)
      if (!names.includes(r)) throw ApplicationFailure.nonRetryable(`run ${runId} has no ${r}`, "MissingInput");
    const stored = new Map<string, string>();
    for (const name of [...SELECT_REQUIRED, ...SELECT_OPTIONAL, ...names.filter(isArticleCsv)]) {
      const p = await store.find(runId, name);
      if (p) stored.set(name, await store.get(p));
    }
    const files = selectFiles(stored);
    const known = new Set(files.filter(([n]) => isArticleCsv(n)).flatMap(([, text]) => articleIds(text)));
    const dir = mkdtempSync(join(tmpdir(), `select-${runId}-`));
    try {
      for (const [name, text] of files) writeFileSync(join(dir, name), text);
      const spec = parseAgentSpec(readFileSync(join(deps.agentsDir, "select.md"), "utf8"));
      await recordOperatorNote(store, runId, "select", note);
      const message = inputMessage(dir, note);
      deps.heartbeat?.();
      const selected = (structured: unknown) => {
        const parsed = SelectedSchema.safeParse(structured);
        if (!parsed.success) throw new Error(`select for run ${runId}: output does not match the schema`);
        const problems = checkSelected(parsed.data, known);
        if (problems.length) throw new Error(`select for run ${runId}: ${problems.join("; ")}`);
        return parsed.data;
      };
      const r = await runStage(
        spec,
        { userMessage: message, inputDir: dir },
        {
          today: await store.runDate(runId),
          runId,
          record: { onUsage: deps.onUsage, stage: "select", runId },
          accept: (out) => void selected(out.structured),
          outputSchema: selectedJsonSchema(),
          ...(deps.query ? { query: deps.query } : {}),
          ...(deps.heartbeat ? { heartbeat: deps.heartbeat } : {}),
          ...(deps.signal?.() ? { signal: deps.signal()! } : {}),
        },
      );
      deps.heartbeat?.();
      const text = JSON.stringify(selected(r.structured), null, 2);
      return force ? await store.replace(runId, SELECT_OUTPUT, text) : await store.put(runId, SELECT_OUTPUT, text);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

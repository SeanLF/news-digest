import type { UsageRow } from "../store/usage.ts";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ApplicationFailure } from "@temporalio/common";
import { assertNoUrls } from "../contracts/ids.ts";
import { parseAgentSpec } from "../runner/prompt.ts";
import { runStage, type SdkQuery } from "../runner/run-stage.ts";
import type { ArtifactStore, Pointer } from "../store/artifacts.ts";

export const RECAP_INPUT = "recent_rss_titles.csv";
export const RECAP_OUTPUT = "recap.txt";
export const NO_RECENT_DIGEST =
  "No digest was sent in the 7 days before this run, so there is no recent coverage to recap.";

export function validRecap(text: string): boolean {
  return text.trim().length > 0;
}

export interface RecapDeps {
  signal?: () => AbortSignal | undefined;
  store: ArtifactStore;
  agentsDir: string;
  query?: SdkQuery;
  heartbeat?: () => void;
  onUsage?: (row: UsageRow) => void | Promise<void>;
}

export function recapActivity(deps: RecapDeps): (runId: number, force?: boolean) => Promise<Pointer> {
  return async (runId, force = false) => {
    const { store } = deps;
    const existing = await store.find(runId, RECAP_OUTPUT);
    if (existing && !force) {
      if (validRecap(await store.get(existing))) return existing;
      await store.quarantine(runId, RECAP_OUTPUT);
    }
    const input = await store.find(runId, RECAP_INPUT);
    if (!input && (await store.find(runId, "article_index.json")))
      return force
        ? await store.replace(runId, RECAP_OUTPUT, NO_RECENT_DIGEST)
        : await store.put(runId, RECAP_OUTPUT, NO_RECENT_DIGEST);
    if (!input)
      throw ApplicationFailure.nonRetryable(`run ${runId} has no ${RECAP_INPUT}; prepare has not run`, "MissingInput");
    const titles = await store.get(input);
    assertNoUrls(titles);
    const spec = parseAgentSpec(readFileSync(join(deps.agentsDir, "recap.md"), "utf8"));
    deps.heartbeat?.();
    const r = await runStage(
      spec,
      { userMessage: `Recent RSS titles (title,date):\n\n${titles}`, inputDir: tmpdir() },
      {
        today: await store.runDate(runId),
        runId,
        record: { onUsage: deps.onUsage, stage: "recap", runId },
        accept: (out) => {
          if (!validRecap(out.text.trim())) throw new Error(`recap for run ${runId}: model returned an empty recap`);
        },
        ...(deps.query ? { query: deps.query } : {}),
        ...(deps.heartbeat ? { heartbeat: deps.heartbeat } : {}),
        ...(deps.signal?.() ? { signal: deps.signal()! } : {}),
      },
    );
    deps.heartbeat?.();
    const text = r.text.trim();
    return force ? await store.replace(runId, RECAP_OUTPUT, text) : await store.put(runId, RECAP_OUTPUT, text);
  };
}

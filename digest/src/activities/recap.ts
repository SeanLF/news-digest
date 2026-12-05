import type { UsageRow } from "../store/usage.ts";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ApplicationFailure } from "@temporalio/common";
import { assertNoUrls } from "../contracts/ids.ts";
import { stageInputKey } from "../runner/input-key.ts";
import { parseAgentSpec } from "../runner/prompt.ts";
import { runStage, type SdkQuery } from "../runner/run-stage.ts";
import type { ArtifactStore, Pointer } from "../store/artifacts.ts";
import { hasCorpus } from "../store/corpus.ts";
import { reusable, storeOutput } from "../store/reuse.ts";

export const RECAP_INPUT = "recent_rss_titles.csv";
export const RECAP_OUTPUT = "recap.txt";
export const NO_RECENT_DIGEST =
  "No digest was sent in the 7 days before this run, so there is no recent coverage to recap.";

const NO_RECENT_KEY = "no-recent-digest";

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
    const input = await store.find(runId, RECAP_INPUT);
    if (!input && (await hasCorpus(store, runId))) {
      const reusedEmpty = await reusable(store, runId, RECAP_OUTPUT, NO_RECENT_KEY, validRecap, force);
      return reusedEmpty ?? (await storeOutput(store, runId, RECAP_OUTPUT, NO_RECENT_DIGEST, NO_RECENT_KEY, force));
    }
    if (!input)
      throw ApplicationFailure.nonRetryable(`run ${runId} has no ${RECAP_INPUT}; prepare has not run`, "MissingInput");
    const titles = await store.get(input);
    assertNoUrls(titles);
    const spec = parseAgentSpec(readFileSync(join(deps.agentsDir, "recap.md"), "utf8"));
    const today = await store.runDate(runId);
    const message = `Recent RSS titles (title,date):\n\n${titles}`;
    const key = stageInputKey(spec, today, new Map(), message);
    const reused = await reusable(store, runId, RECAP_OUTPUT, key, validRecap, force);
    if (reused) return reused;
    deps.heartbeat?.();
    const r = await runStage(
      spec,
      { userMessage: message, inputDir: tmpdir() },
      {
        today,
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
    return await storeOutput(store, runId, RECAP_OUTPUT, text, key, force);
  };
}

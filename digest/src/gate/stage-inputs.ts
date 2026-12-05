import type { Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { coherenceActivity } from "../activities/coherence.ts";
import { repairActivity } from "../activities/repair.ts";
import { selectActivity } from "../activities/select.ts";
import { writeActivities } from "../activities/write.ts";
import { initMessage } from "../runner/fake-init.ts";
import type { SdkQuery } from "../runner/run-stage.ts";
import type { ArtifactStore, Pointer } from "../store/artifacts.ts";

export interface Captured {
  system: string;
  prompt: string;
  files: [string, string][];
}

const DIR = "<input dir>";

export function render(c: Captured, dir?: string): string {
  const norm = (t: string) => (dir ? t.replaceAll(dir, DIR) : t);
  return [
    `=== system ===\n${norm(c.system)}`,
    `=== prompt ===\n${norm(c.prompt)}`,
    ...c.files.map(([n, t]) => `=== file ${n} ===\n${norm(t)}`),
    "",
  ].join("\n");
}

function capturing(sink: Map<string, string>, name: () => string): SdkQuery {
  return (({ prompt, options }: { prompt: string; options?: Options }) =>
    (async function* () {
      const dir = options?.cwd;
      const files: [string, string][] = dir
        ? readdirSync(dir)
            .toSorted()
            .map((f) => [f, readFileSync(join(dir, f), "utf8")])
        : [];
      const system =
        typeof options?.systemPrompt === "string" ? options.systemPrompt : JSON.stringify(options?.systemPrompt);
      sink.set(name(), render({ system, prompt, files }, dir));
      yield initMessage(options);
      yield {
        type: "result",
        subtype: "error_during_execution",
        is_error: true,
        result: "",
        usage: {},
        total_cost_usd: 0,
        duration_ms: 0,
        num_turns: 0,
        session_id: "capture",
      } as unknown as SDKMessage;
    })()) as unknown as SdkQuery;
}

async function need(store: ArtifactStore, run: number, name: string): Promise<Pointer> {
  const p = await store.find(run, name);
  if (!p) throw new Error(`run ${run} has no ${name}`);
  return p;
}

const swallow = (p: Promise<unknown>): Promise<void> =>
  p.then(
    () => undefined,
    () => undefined,
  );

export async function captureStageInputs(
  store: ArtifactStore,
  run: number,
  agentsDir: string,
  repairReport: string,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  let current = "";
  const deps = { store, agentsDir, query: capturing(out, () => current) };
  const [clusters, recap, selected] = await Promise.all(
    ["clusters.json", "recap.txt", "selected.json"].map((n) => need(store, run, n)),
  );
  current = "select";
  await swallow(selectActivity(deps)(run, clusters!, recap!, undefined, { force: true }));
  const write = writeActivities(deps);
  const { plans } = await write.planStories(run, selected!, clusters!);
  for (const plan of plans) {
    current = `write-s${String(plan.index).padStart(2, "0")}`;
    await swallow(write.writeStory(run, plan, selected!, undefined, true));
  }
  const drafts = await Promise.all(
    (await store.names(run))
      .filter((n) => /^draft_s\d+\.json$/.test(n))
      .toSorted()
      .map((n) => need(store, run, n)),
  );
  current = "coherence";
  await swallow(coherenceActivity(deps)(run, drafts, await need(store, run, "article_fulltext.json"), undefined, true));
  current = "repair";
  await swallow(
    repairActivity({ ...deps, maxAttempts: 1 })(
      run,
      drafts,
      await store.replace(run, "coherence_report.json", repairReport),
      true,
    ),
  );
  return out;
}

import type { UsageRow } from "../store/usage.ts";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertNoUrls } from "../contracts/ids.ts";
import { PREHEADER_MAX_CHARS } from "../contracts/selections.ts";
import { stageInputKey } from "../runner/input-key.ts";
import { parseAgentSpec } from "../runner/prompt.ts";
import { runStage, type SdkQuery } from "../runner/run-stage.ts";
import type { ArtifactStore, Pointer } from "../store/artifacts.ts";
import { reusable, storeOutput } from "../store/reuse.ts";
import type { StoryPlan } from "./index.ts";
import type { WrittenStory } from "../contracts/draft.ts";

export const PREHEADER_OUTPUT = "preheader.json";
export const preheaderLine = (text: string): string => (JSON.parse(text) as { line: string }).line;

export function truncateOnWordBoundary(input: string, max: number): string {
  const text = Array.from(input);
  if (text.length <= max) return input;
  const budget = max - 1;
  let head = text.slice(0, budget).join("");
  if (!/\s/.test(text[budget] ?? "") && !/\s/.test(text[budget - 1] ?? "")) {
    const cut = head.lastIndexOf(" ");
    if (cut > 0) head = head.slice(0, cut);
  }
  return `${head.trimEnd()}…`;
}

const LABELS = ["preheader", "preheader line", "here is the preheader", "the preheader"];
const LABEL_RE = new RegExp(
  `^\\**\\s*(?:${LABELS.map((l) => l.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\s*\\**\\s*:\\**\\s*`,
  "i",
);
const LIST_RE = /^\s*(?:[-*•]|\d+[.)])\s+/;
const QUOTES: [string, string][] = [
  ['"', '"'],
  ["'", "'"],
  ["“", "”"],
  ["‘", "’"],
];

export function cleanPreheader(text: string): string {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("```"));
  while (lines.length && lines[0]!.replace(LABEL_RE, "").trim() === "") lines.shift();
  if (!lines.length) return "";
  let first = lines[0]!.replace(LIST_RE, "").replace(LABEL_RE, "").trim();
  for (const [o, c] of QUOTES)
    if (first.length > 1 && first.startsWith(o) && first.endsWith(c)) first = first.slice(1, -1).trim();
  return truncateOnWordBoundary(first, PREHEADER_MAX_CHARS);
}

export interface PreheaderDeps {
  signal?: () => AbortSignal | undefined;
  store: ArtifactStore;
  agentsDir: string;
  query?: SdkQuery;
  heartbeat?: () => void;
  onUsage?: (row: UsageRow) => void | Promise<void>;
}

export function preheaderActivity(deps: PreheaderDeps) {
  return async (runId: number, drafts: Pointer[], force = false): Promise<Pointer> => {
    const { store } = deps;
    const heads: Record<"must_know" | "should_know", { headline: string }[]> = { must_know: [], should_know: [] };
    const items: { plan: StoryPlan; story: WrittenStory }[] = [];
    for (const d of drafts) items.push(JSON.parse(await store.get(d)) as { plan: StoryPlan; story: WrittenStory });
    items.sort((a, b) => a.plan.index - b.plan.index);
    for (const { plan, story } of items) heads[plan.tier].push({ headline: story.headline });
    const input = JSON.stringify(heads);
    const message = JSON.stringify(heads, null, 2);
    assertNoUrls(message);
    const spec = parseAgentSpec(readFileSync(join(deps.agentsDir, "preheader.md"), "utf8"));
    const today = await store.runDate(runId);
    const key = stageInputKey(spec, today, new Map(), message);
    const reused = await reusable(
      store,
      runId,
      PREHEADER_OUTPUT,
      key,
      (text) => {
        const prior = JSON.parse(text) as { input?: string; line?: string };
        return prior.input === input && !!prior.line?.trim();
      },
      force,
    );
    if (reused) return reused;
    deps.heartbeat?.();
    const r = await runStage(
      spec,
      { userMessage: message, inputDir: tmpdir() },
      {
        today,
        runId,
        record: { onUsage: deps.onUsage, stage: "preheader", runId },
        accept: (out) => {
          if (!cleanPreheader(out.text)) throw new Error(`preheader for run ${runId}: nothing usable in the reply`);
        },
        ...(deps.query ? { query: deps.query } : {}),
        ...(deps.heartbeat ? { heartbeat: deps.heartbeat } : {}),
        ...(deps.signal?.() ? { signal: deps.signal()! } : {}),
      },
    );
    const line = cleanPreheader(r.text);
    const doc = JSON.stringify({ input, line });
    return await storeOutput(store, runId, PREHEADER_OUTPUT, doc, key, force);
  };
}

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CoherenceReportSchema,
  coherenceReportJsonSchema,
  unmatched,
  unbackedFails,
  type CoherenceReport,
} from "../contracts/coherence.ts";
import type { Draft, WrittenStory } from "../contracts/draft.ts";
import { storyIdOf } from "../contracts/plan.ts";
import {
  buildInlineGrepBody,
  buildReadLoopBody,
  coherenceFiles,
  coherenceMessage,
  DRAFT_FILE,
  type CheckerShape,
} from "../render/model/coherence.ts";
import { stageInputKey } from "../runner/input-key.ts";
import { parseAgentSpec } from "../runner/prompt.ts";
import { runStage, type OnUsage, type SdkQuery, type UsageRecord } from "../runner/run-stage.ts";
import type { ArtifactStore, Pointer } from "../store/artifacts.ts";
import { reusable, storeOutput } from "../store/reuse.ts";
import type { StoryPlan } from "./index.ts";
import { citedCorpus, draftIds } from "./cited.ts";
import { recordOperatorNote } from "./operator-note.ts";

export const COHERENCE_OUTPUT = "coherence_report.json";
export const DRAFT_OUTPUT = DRAFT_FILE;

export type { CheckerShape };

export async function draftFrom(store: ArtifactStore, drafts: Pointer[]): Promise<Draft> {
  const out: Draft = { must_know: [], should_know: [], preheader: "" };
  const items: { plan: StoryPlan; story: WrittenStory }[] = [];
  for (const d of drafts) items.push(JSON.parse(await store.get(d)) as { plan: StoryPlan; story: WrittenStory });
  items.sort((a, b) => a.plan.index - b.plan.index);
  for (const { plan, story } of items) out[plan.tier].push({ story_id: storyIdOf(plan), ...story });
  return out;
}

export interface CoherenceDeps {
  signal?: () => AbortSignal | undefined;
  store: ArtifactStore;
  agentsDir: string;
  query?: SdkQuery;
  heartbeat?: () => void;
  onUsage?: OnUsage;
}

export function coherenceActivity(deps: CoherenceDeps) {
  return async (
    runId: number,
    drafts: Pointer[],
    _fulltext: Pointer,
    note?: string,
    force = false,
  ): Promise<Pointer> => {
    const { store } = deps;
    const draft = await draftFrom(store, drafts);
    const draftText = JSON.stringify(draft, null, 2);
    const key = await coherenceInputKey(deps, runId, draftText, note);
    const reused = await reusable(
      store,
      runId,
      COHERENCE_OUTPUT,
      key,
      (text) => {
        const parsed = CoherenceReportSchema.safeParse(JSON.parse(text));
        return parsed.success && unmatched(parsed.data, draft).length === 0;
      },
      force,
    );
    if (reused) return reused;
    const existingDraft = await store.find(runId, DRAFT_OUTPUT);
    const sameDraft = existingDraft !== undefined && (await store.get(existingDraft)) === draftText;
    if (!force && existingDraft && !sameDraft) await store.quarantine(runId, DRAFT_OUTPUT);
    await recordOperatorNote(store, runId, "coherence", note);
    const checked = await runChecker(deps, runId, draftText, {
      stage: "coherence",
      ...(note ? { note } : {}),
      accept: (report) => {
        const gaps = unmatched(report, draft);
        if (gaps.length)
          throw new Error(
            `coherence for run ${runId}: ${gaps.length} unmatched by story id: ${gaps.slice(0, 3).join("; ")}`,
          );
      },
    });
    const write = (name: string, text: string) =>
      force ? store.replace(runId, name, text) : store.put(runId, name, text);
    if (force || !sameDraft) await write(DRAFT_OUTPUT, draftText);
    return storeOutput(store, runId, COHERENCE_OUTPUT, JSON.stringify(checked.report, null, 2), key, force);
  };
}

const INPUT_PLACEHOLDER = "<input>";

function checkerInput(
  agentsDir: string,
  draftText: string,
  corpus: [string, string][],
  shape: CheckerShape,
  dir: string,
  note?: string,
) {
  const files = coherenceFiles(draftText, corpus);
  const spec = parseAgentSpec(readFileSync(join(agentsDir, "coherence.md"), "utf8"));
  const body = shape === "inline-grep" ? buildInlineGrepBody(spec.body, dir) : buildReadLoopBody(spec.body);
  const message = coherenceMessage(shape, dir, files, note);
  const sent = { ...spec, body, ...(shape === "read-loop" ? { tools: ["Read" as const] } : {}) };
  return { spec, files, message, sent };
}

export async function coherenceInputKey(
  deps: Pick<CoherenceDeps, "store" | "agentsDir">,
  runId: number,
  draftText: string,
  note?: string,
): Promise<string> {
  const corpus = await citedCorpus(deps.store, runId, draftIds(JSON.parse(draftText) as Draft));
  const { sent, files, message } = checkerInput(
    deps.agentsDir,
    draftText,
    corpus,
    "read-loop",
    INPUT_PLACEHOLDER,
    note,
  );
  return stageInputKey(sent, await deps.store.runDate(runId), new Map(files), message);
}

export async function runChecker(
  deps: CoherenceDeps,
  runId: number,
  draftText: string,
  call: { stage: string; note?: string; accept?: (report: CoherenceReport) => void },
) {
  const { store } = deps;
  const corpus = await citedCorpus(store, runId, draftIds(JSON.parse(draftText) as Draft));
  return checkDraft(deps, draftText, corpus, await store.runDate(runId), call.note, "read-loop", runId, {
    record: { onUsage: deps.onUsage, stage: call.stage, runId },
    ...(call.accept ? { accept: call.accept } : {}),
  });
}

export async function checkDraft(
  deps: Pick<CoherenceDeps, "agentsDir" | "query" | "heartbeat" | "signal">,
  draftText: string,
  corpus: [string, string][],
  today: string,
  note?: string,
  shape: CheckerShape = "read-loop",
  runId?: number,
  call: { record?: UsageRecord; accept?: (report: CoherenceReport) => void } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "coherence-"));
  try {
    const { spec, files, message, sent } = checkerInput(deps.agentsDir, draftText, corpus, shape, dir, note);
    for (const [name, text] of files) writeFileSync(join(dir, name), text);
    deps.heartbeat?.();
    const r = await runStage(
      sent,
      { userMessage: message, inputDir: dir },
      {
        today,
        ...(runId === undefined ? {} : { runId }),
        outputSchema: coherenceReportJsonSchema(),
        ...(call.record ? { record: call.record } : {}),
        accept: (out) => {
          const parsed = CoherenceReportSchema.safeParse(out.structured);
          if (!parsed.success) throw new Error("coherence: report does not match the schema");
          call.accept?.(parsed.data);
        },
        ...(deps.query ? { query: deps.query } : {}),
        ...(deps.heartbeat ? { heartbeat: deps.heartbeat } : {}),
        ...(deps.signal?.() ? { signal: deps.signal()! } : {}),
      },
    );
    deps.heartbeat?.();
    const parsed = CoherenceReportSchema.parse(r.structured);
    return {
      model: spec.model,
      thinking: spec.thinking,
      effort: r.effort,
      prompt: sent,
      tokens: r.usage,
      report: parsed,
      costUsd: r.costUsd,
      durationMs: r.durationMs,
      numTurns: r.numTurns,
      toolCalls: r.toolCalls.length,
      unbacked: shape === "inline-grep" ? unbackedFails(parsed, r.toolCalls) : null,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

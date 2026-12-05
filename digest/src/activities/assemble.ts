import { ApplicationFailure } from "@temporalio/common";
import { CoherenceReportSchema, failedAngles, type Claim } from "../contracts/coherence.ts";
import { leaksInternalId, stripInternalIds } from "../contracts/leaks.ts";
import {
  NOT_COVERED_BLURB_MAX_LEN,
  PREHEADER_MAX_CHARS,
  SelectionsSchema,
  type Selections,
} from "../contracts/selections.ts";
import { log } from "../log.ts";
import type { ArtifactStore, Pointer } from "../store/artifacts.ts";
import { loadCorpus } from "../store/corpus.ts";
import { storyStates } from "../contracts/story.ts";
import { claimKey, type AttributionDoc } from "./attribute.ts";
import { draftFrom } from "./coherence.ts";
import { preheaderLine, truncateOnWordBoundary } from "./preheader.ts";
import type { ResolutionDoc } from "../contracts/repair.ts";
import { SelectedSchema } from "../contracts/selected.ts";

export const SELECTIONS_OUTPUT = "selections.json";

export function clusterFor(ids: string[], owner: Map<string, string>): string | undefined {
  const counts = new Map<string, number>();
  for (const a of new Set(ids)) {
    const s = owner.get(a);
    if (s) counts.set(s, (counts.get(s) ?? 0) + 1);
  }
  let best: string | undefined;
  for (const [s, n] of counts) if (best === undefined || n > (counts.get(best) ?? 0)) best = s;
  return best;
}

export interface AssembleReport {
  shipped: number;
  dropped: string[];
  repaired: number;
  blanked: number;
  removed: number;
  angles_dropped: number;
}
export interface AssembleOptions {
  removeUnsupported?: boolean;
  attribution?: Pointer | null;
}
type Read = "full" | "truncated" | "summary";
const TRUNCATED = "\n[truncated]";
export const MIN_READ_WORDS = 150;

export async function assemble(
  store: ArtifactStore,
  runId: number,
  drafts: Pointer[],
  report: Pointer,
  repair: Pointer,
  preheader: Pointer | null,
  opts: AssembleOptions = {},
): Promise<{ selections: Selections; report: AssembleReport }> {
  const draft = await draftFrom(store, drafts);
  const results = CoherenceReportSchema.parse(JSON.parse(await store.get(report))).results;
  const resolution = JSON.parse(await store.get(repair)) as ResolutionDoc;
  const bodies = new Map<string, string>(
    (await loadCorpus(store, runId)).flatMap((a) => (a.ninjs.bodies?.[0] ? [[a.id, a.ninjs.bodies[0].value]] : [])),
  );
  const read = (id: string): Read => {
    const t = bodies.get(id);
    return !t
      ? "summary"
      : t.endsWith(TRUNCATED)
        ? "truncated"
        : t.split(/\s+/).filter(Boolean).length < MIN_READ_WORDS
          ? "summary"
          : "full";
  };
  const attributions = opts.attribution
    ? (JSON.parse(await store.get(opts.attribution)) as AttributionDoc).stories
    : {};
  const owner = new Map<string, string>();
  const clusters = await store.find(runId, "clusters.json");
  if (clusters)
    for (const c of (JSON.parse(await store.get(clusters)) as { clusters: { story: string; article_ids: string[] }[] })
      .clusters)
      for (const a of c.article_ids) owner.set(a, c.story);
  const out: AssembleReport = { shipped: 0, dropped: [], repaired: 0, blanked: 0, removed: 0, angles_dropped: 0 };
  const sel: Record<"must_know" | "should_know", Selections["must_know"]> = { must_know: [], should_know: [] };
  for (const held of storyStates(draft, results, resolution.results)) {
    const { tier } = held;
    if (held.state === "dropped") {
      out.dropped.push(held.story.headline);
      continue;
    }
    if (held.state === "repaired") out.repaired++;
    if (held.state === "checked" && held.blanked) out.blanked++;
    const { story_id: _, ...story } = held.story;
    const item = { ...story, why_it_matters: story.why_it_matters ?? "" };
    const checkedClaims: Claim[] =
      held.state === "repaired" ? held.rechecked : held.state === "checked" ? held.checked : [];
    const attributed = attributions[held.story_id];
    const verified = new Map(attributed?.complete ? attributed.claims.map((c) => [claimKey(c), c.supported_by]) : []);
    const liveClaims = checkedClaims
      .filter((c) => c.field !== "why_it_matters" || (tier === "must_know" && item.why_it_matters.trim() !== ""))
      .map((c) => ({ ...c, supported_by: verified.get(claimKey(c)) ?? c.supported_by }));
    const backed = new Set(liveClaims.flatMap((c) => c.supported_by));
    const attributedInFull = attributed?.complete === true && liveClaims.every((c) => verified.has(claimKey(c)));
    const differing = new Set(
      (attributed?.claims ?? [])
        .filter((c) => liveClaims.some((l) => claimKey(l) === claimKey(c)))
        .flatMap((c) => c.differs.map((d) => d.article_id)),
    );
    if (opts.removeUnsupported && attributedInFull && liveClaims.length) {
      if (!item.sources.some((x) => backed.has(x.article_id)))
        log.warn({
          stage: "assemble",
          runId,
          headline: story.headline,
          warning: "no source backs any claim; the check and its claims disagree, nothing removed",
        });
      else {
        const unbacked = item.sources.filter(
          (x) =>
            read(x.article_id) === "full" &&
            !backed.has(x.article_id) &&
            !differing.has(x.article_id) &&
            !attributed?.unverified.includes(x.article_id),
        );
        if (unbacked.length) {
          item.sources = item.sources.filter((x) => !unbacked.includes(x));
          out.removed += unbacked.length;
          log.info({
            stage: "assemble",
            runId,
            headline: story.headline,
            removed: unbacked.map((x) => x.article_id),
            reason: "read in full, backs no claim",
          });
        }
      }
    }
    const remaining = new Set(item.sources.map((x) => x.article_id));
    if (liveClaims.length)
      (item as { claims?: Claim[] }).claims = liveClaims.map((c) => ({
        ...c,
        supported_by: c.supported_by.filter((id) => remaining.has(id)),
      }));
    const failed = failedAngles(results, held.story_id);
    const misquoted = (item.reporting_varies ?? []).filter((e) => e.article_id && failed.has(e.article_id));
    if (item.reporting_varies && misquoted.length) {
      item.reporting_varies = item.reporting_varies.filter((e) => !misquoted.includes(e));
      out.angles_dropped += misquoted.length;
      log.info({
        stage: "assemble",
        runId,
        headline: story.headline,
        angles_dropped: misquoted.map((e) => e.article_id),
        reason: "the angle's own article does not state it",
      });
    }
    if (item.reporting_varies) {
      const cited = remaining;
      const rv = item.reporting_varies
        .filter((e) => e.article_id !== undefined && cited.has(e.article_id))
        .map((e) => ({
          source: stripInternalIds(e.source),
          angle: stripInternalIds(e.angle),
          bias: stripInternalIds(e.bias),
          article_id: e.article_id,
        }))
        .filter((e) => e.source && e.angle);
      const dropped = item.reporting_varies.length - rv.length;
      if (dropped)
        log.warn({
          stage: "assemble",
          runId,
          warning: "reporting_varies angles dropped for naming no cited article",
          headline: story.headline,
          dropped,
        });
      if (rv.length) item.reporting_varies = rv;
      else delete item.reporting_varies;
    }
    const cid = clusterFor(
      item.sources.map((s) => s.article_id),
      owner,
    );
    const kept = { ...item, ...(cid ? { cluster_id: cid } : {}) };
    if (tier === "should_know") delete (kept as { why_it_matters?: string }).why_it_matters;
    sel[tier].push(kept);
  }
  if (!sel.must_know.length)
    throw ApplicationFailure.nonRetryable(
      `run ${runId}: no must_know story survived (dropped ${out.dropped.length}); refusing an empty broadcast`,
      "EmptyDigest",
    );
  let pre = preheader ? preheaderLine(await store.get(preheader)).trim() : "";
  if (!pre) pre = [...sel.must_know, ...sel.should_know].map((s) => s.headline.trim()).find(Boolean) ?? "";
  const selected = await store.find(runId, "selected.json");
  let blurb: string | undefined;
  if (selected) {
    const b = SelectedSchema.safeParse(JSON.parse(await store.get(selected))).data?.not_covered_blurb?.trim();
    if (b && !leaksInternalId(b)) blurb = truncateOnWordBoundary(b, NOT_COVERED_BLURB_MAX_LEN);
  }
  const selections = {
    must_know: sel.must_know,
    should_know: sel.should_know,
    preheader: truncateOnWordBoundary(pre, PREHEADER_MAX_CHARS),
    ...(blurb ? { not_covered_blurb: blurb } : {}),
  };
  const parsed = SelectionsSchema.safeParse(selections);
  if (!parsed.success)
    throw ApplicationFailure.nonRetryable(
      `run ${runId}: assembled selections fail the contract: ${parsed.error.issues
        .slice(0, 3)
        .map((i) => `${i.path.join(".")} ${i.message}`)
        .join("; ")}`,
      "ContractViolation",
    );
  out.shipped = sel.must_know.length + sel.should_know.length;
  return { selections: parsed.data, report: out };
}

export function assembleActivity(deps: { store: ArtifactStore; removeUnsupported?: boolean }) {
  return async (
    runId: number,
    drafts: Pointer[],
    report: Pointer,
    repair: Pointer,
    preheader: Pointer | null,
    attribution: Pointer | null,
    force = false,
  ): Promise<Pointer> => {
    const { selections, report: r } = await assemble(deps.store, runId, drafts, report, repair, preheader, {
      removeUnsupported: deps.removeUnsupported ?? false,
      attribution,
    });
    log.info({ stage: "assemble", runId, ...r });
    const text = JSON.stringify(selections, null, 2);
    const existing = await deps.store.find(runId, SELECTIONS_OUTPUT);
    if (existing && !force && (await deps.store.get(existing)) !== text)
      await deps.store.quarantine(runId, SELECTIONS_OUTPUT);
    return force
      ? await deps.store.replace(runId, SELECTIONS_OUTPUT, text)
      : await deps.store.put(runId, SELECTIONS_OUTPUT, text);
  };
}

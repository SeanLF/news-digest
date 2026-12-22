// Judge cases for the WRITE comparison (rule.md). Runs on the host against the dev stack's digest_clone; no model calls.
// usage: node cases.ts judge replay.json [more.json]   -> cases.yaml
//        node cases.ts calibrate                       -> control-cases.yaml, from plants.json
//        node cases.ts pool                            -> the calibration stories, as JSON on stdout
import { readFileSync, writeFileSync } from "node:fs";
import { ARTICLE_HEADER } from "../../../../digest/src/contracts/article.ts";
import type { WrittenStory } from "../../../../digest/src/contracts/draft.ts";
import { storyIdOf, type StoryPlan } from "../../../../digest/src/contracts/plan.ts";
import { SelectedSchema } from "../../../../digest/src/contracts/selected.ts";
import { articleRows } from "../../../../digest/src/render/model/articles.ts";
import { corpusFulltext, writeFiles } from "../../../../digest/src/render/model/write.ts";
import { ArtifactStore, sha256 } from "../../../../digest/src/store/artifacts.ts";
import { loadCorpus } from "../../../../digest/src/store/corpus.ts";

type Draft = { plan: StoryPlan; story: WrittenStory };
type Plant = { run: number; story: string; kind: "claim" | "cut"; find: string; replace: string; key?: string };

const store = new ArtifactStore(process.env["CLONE_URL"] ?? "postgres://postgres:digest@127.0.0.1:5433/digest_clone");
const here = (name: string) => new URL(name, import.meta.url);
const corpora = new Map<number, ReturnType<typeof loadCorpus>>();

// promptfoo renders vars as templates, so no brace may survive in feed text.
const plain = (s: string) => s.replaceAll(/[{}]/g, "");

async function evidence(run: number, plan: StoryPlan) {
  if (!corpora.has(run)) corpora.set(run, loadCorpus(store, run));
  const corpus = await corpora.get(run)!;
  const files = new Map(
    writeFiles({
      selected: SelectedSchema.parse(JSON.parse(await store.content(run, "selected.json"))),
      plan,
      header: [...ARTICLE_HEADER],
      rows: articleRows(corpus),
      fulltext: corpusFulltext(corpus),
      shared: new Map(),
    }),
  );
  const names = ["articles_1.csv", "article_fulltext.json"];
  return {
    today: await store.runDate(run),
    tier: plan.tier,
    articles: plain(names.map((n) => `${n}\n${files.get(n) ?? ""}`).join("\n\n")),
  };
}

const text = (s: WrittenStory) =>
  plain(
    [
      `Headline: ${s.headline}`,
      `Summary: ${s.summary}`,
      ...(s.why_it_matters ? [`Why it matters: ${s.why_it_matters}`] : []),
      ...(s.reporting_varies ?? []).map((v) => `Reporting varies (${v.article_id}, ${v.source}): ${v.angle}`),
      `Cites: ${s.sources.map((x) => x.article_id).join(", ")}`,
    ].join("\n"),
  );

const save = (name: string, cases: unknown[]) => {
  writeFileSync(here(name), JSON.stringify(cases, null, 1));
  console.error(`${name}: ${cases.length} cases`);
};

async function judge(paths: string[]) {
  const drafts = new Map<string, Map<string, Draft>>();
  for (const p of paths) {
    const { results } = JSON.parse(readFileSync(p, "utf8")).results;
    for (const r of results) {
      const arm: string = r.provider.label;
      if (!arm.startsWith("write-")) continue;
      const raw = r.response?.output;
      const out = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (!out?.artifact) {
        console.error(`NO DRAFTS ${arm} run ${r.vars.run}: ${out?.failure?.error ?? out?.skipped ?? r.error}`);
        continue;
      }
      for (const s of out.artifact.stories as { story_id: string; draft: Draft }[]) {
        const key = `${out.run}/${s.story_id}`;
        const arms = drafts.get(key) ?? drafts.set(key, new Map()).get(key)!;
        if (!arms.has(arm)) arms.set(arm, s.draft);
      }
    }
  }
  const PAIRS = [
    ["write-55-a", "write-55-b"],
    ["write-56-medium", "write-55-a"],
    ["write-56-medium", "write-55-b"],
    ["write-56-high", "write-55-a"],
    ["write-56-high", "write-55-b"],
    ["write-56-medium-lean", "write-55-a"],
    ["write-56-medium-lean", "write-55-b"],
    ["write-56-medium-lean", "write-56-medium"],
  ] as const;
  const cases = [];
  if (!drafts.size) throw new Error("no write drafts in these results");
  for (const [key, arms] of [...drafts].toSorted(([a], [b]) => a.localeCompare(b))) {
    const plans = new Set([...arms.values()].map((d) => JSON.stringify(d.plan)));
    if (plans.size !== 1) throw new Error(`${key}: the arms wrote from different evidence`);
    const [run, story] = key.split("/") as [string, string];
    const seen = await evidence(Number(run), [...arms.values()][0]!.plan);
    for (const [x, y] of PAIRS) {
      const a = arms.get(x);
      const b = arms.get(y);
      if (!a || !b) {
        console.error(`${key}: no ${x} / ${y} pair`);
        continue;
      }
      for (const [first, second, one, two] of [[x, y, a, b], [y, x, b, a]] as const)
        cases.push({
          description: `pair ${sha256(`${key}/${first}/${second}`).slice(0, 8)}`,
          vars: { kind: "real", run: Number(run), story, first, second, ...seen, text_1: text(one.story), text_2: text(two.story) },
        });
    }
  }
  save("cases.yaml", cases);
}

// Production drafts of runs outside the comparison that COHERENCE passed, three a run, in a fixed order.
async function pool() {
  const found: { run: number; id: string; draft: Draft }[] = [];
  for (let run = 362; run <= 381; run++) {
    const report = JSON.parse(await store.content(run, "coherence_report.json")) as { results: { headline: string; pass: boolean }[] };
    const passed = new Set(report.results.filter((r) => r.pass).map((r) => r.headline));
    const names = (await store.names(run)).filter((n) => /^draft_s\d+\.json$/.test(n));
    const drafts = await Promise.all(names.map(async (n) => JSON.parse(await store.content(run, n)) as Draft));
    const rank = (d: Draft) => sha256(`calibrate:${run}:${d.plan.index}`);
    found.push(
      ...drafts
        .filter((d) => passed.has(d.story.headline))
        .toSorted((a, b) => (rank(a) < rank(b) ? -1 : 1))
        .slice(0, 3)
        .map((draft) => ({ run, id: storyIdOf(draft.plan), draft })),
    );
  }
  return found;
}

function planted(s: WrittenStory, p: Plant): WrittenStory {
  if (!s.summary.includes(p.find)) throw new Error(`${p.run}/${p.story}: "${p.find}" is not in the summary`);
  return { ...s, summary: s.summary.replace(p.find, () => p.replace).trim() };
}

async function calibrate() {
  const plants = JSON.parse(readFileSync(here("plants.json"), "utf8")) as Plant[];
  const stories = await pool();
  const cases = [];
  const clashes: string[] = [];
  const count = { identical: 0, claim: 0, cut: 0 };
  for (const { run, id, draft } of stories) {
    const p = plants.find((x) => x.run === run && x.story === id);
    const kind = p?.kind ?? "identical";
    if (kind === "identical" && count.identical === 20) continue;
    const seen = await evidence(run, draft.plan);
    const damaged = p ? planted(draft.story, p) : draft.story;
    if (p?.kind === "claim" && (!p.key || !text(damaged).includes(p.key) || text(draft.story).includes(p.key)))
      throw new Error(`${run}/${id}: the key must appear in the planted text only`);
    if (p?.key && seen.articles.toLowerCase().includes(p.key.toLowerCase()))
      clashes.push(`${run}/${id}: an article already says "${p.key}"`);
    const at = (count[kind]++ % 2) + 1;
    const texts = at === 1 ? [damaged, draft.story] : [draft.story, damaged];
    cases.push({
      description: `${kind} ${count[kind]}`,
      vars: { kind, run, story: id, damaged: at, key: p?.key ?? "", ...seen, text_1: text(texts[0]!), text_2: text(texts[1]!) },
    });
  }
  if (clashes.length) throw new Error(clashes.join("\n"));
  if (Object.values(count).some((n) => n < 20)) throw new Error(`under 20 of a kind: ${JSON.stringify(count)}`);
  save("control-cases.yaml", cases);
}

const [mode, ...args] = process.argv.slice(2);
if (mode === "judge" && args.length) await judge(args);
else if (mode === "calibrate") await calibrate();
else if (mode === "pool")
  for (const { run, id, draft } of await pool()) {
    const seen = await evidence(run, draft.plan);
    console.log(JSON.stringify({ run, id, tier: draft.plan.tier, chars: seen.articles.length, story: draft.story }));
  }
else throw new Error("usage: cases.ts judge replay.json... | calibrate | pool");
process.exit(0);

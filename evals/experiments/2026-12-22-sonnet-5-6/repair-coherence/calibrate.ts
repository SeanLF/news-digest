// usage: node calibrate.ts -> calibrate-{coherence,repair}-cases.yaml, from calibration.jsonl (known answers) and data.jsonl
import { articlesText, jsonl, loadRuns, plain, writeCases } from "./lib.ts";

const runs = loadRuns();
const coherence: unknown[] = [];
const repair: unknown[] = [];
const once = (text: string, part: string, where: string) => {
  if (text.split(part).length !== 2) throw new Error(`${where}: not exactly once in the summary: ${part}`);
};
for (const [i, e] of jsonl("calibration.jsonl").entries()) {
  const run = runs.get(e.run)!;
  const s = run.stories.find((x) => x.story_id === e.story)!;
  const clean = s["summary"] as string;
  const where = `${e.run} ${e.story}`;
  once(clean, e.old, where);
  once(clean, e.lose, where);
  const planted = clean.replace(e.old, () => e.new);
  const articles = plain(articlesText(run, s.sources.map((x) => x.article_id)));
  const item = (summary: string) => plain(`headline: ${s["headline"]}\nsummary: ${summary}${s["why_it_matters"] ? `\nwhy_it_matters: ${s["why_it_matters"]}` : ""}`);
  const c = (known: string, text: string, objection: string) =>
    coherence.push({ vars: { case: `k${coherence.length}`, known, kind: e.kind, field: "summary", text: plain(text), objection: plain(objection), item: item(text), articles } });
  c("right", planted, e.objection);
  c("wrong", clean, e.false_objection);
  const rest = plain(`headline: ${s["headline"]}`);
  const r = (known: string, after: string) =>
    repair.push({ vars: { case: `k${repair.length}`, known, kind: e.kind, objection: plain(`summary: ${e.objection}`), before: plain(`summary: ${planted}`), after: plain(`summary: ${after}`), rest, articles } });
  r("good", clean);
  const bad = ["unfixed", "added", "lost"][i % 3]!;
  r(bad, { unfixed: planted, added: `${clean} ${e.extra}`, lost: clean.replace(e.lose, "").trim() }[bad]!);
}
writeCases("calibrate-coherence-cases.yaml", coherence);
writeCases("calibrate-repair-cases.yaml", repair);
console.log(`coherence ${coherence.length} cases, repair ${repair.length}`);

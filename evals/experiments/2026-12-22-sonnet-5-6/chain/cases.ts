// usage: node cases.ts calibrate | audit REPLAY.json | confirm AUDIT.json -> *-cases.yaml, and audit-key.jsonl (which arm is which)
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { articlesText, jsonl, loadRuns, outputs, plain } from "../repair-coherence/lib.ts";

const HERE = new URL("./", import.meta.url).pathname;
const [mode, path] = process.argv.slice(2);
const save = (name: string, cases: unknown[]) => { writeFileSync(HERE + name, JSON.stringify(cases, null, 1)); console.log(`${name}: ${cases.length} cases`); };
const lines = (s: any): [string, string, string[]][] => [
  ...["headline", "summary", "why_it_matters"].filter((f) => s[f]).map((f): [string, string, string[]] => [f, s[f], []]),
  ...((s.reporting_varies ?? []) as any[]).map((a): [string, string, string[]] => [`reporting_varies ${a.article_id}`, `${a.source}: ${a.angle}`, [a.article_id]]),
];
const show = (s: any) => plain(lines(s).map(([f, t]) => `${f}: ${t}`).join("\n"));
const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 12);

if (mode === "calibrate") {
  const runs = loadRuns();
  save("calibrate-cases.yaml", jsonl("calibration.jsonl").map((e, i) => {
    const run = runs.get(e.run)!;
    const s = run.stories.find((x) => x.story_id === e.story)! as any;
    if (s.summary.split(e.old).length !== 2) throw new Error(`${e.run} ${e.story}: not exactly once`);
    const planted = { headline: s.headline, summary: s.summary.replace(e.old, () => e.new), why_it_matters: s.why_it_matters };
    return { vars: { case: `k${i}`, planted: plain(e.new), original: plain(e.old), kind: e.kind, item: show(planted), articles: plain(articlesText(run, s.sources.map((x: any) => x.article_id))) } };
  }));
} else if (mode === "audit") {
  const runs = loadRuns();
  const rows = outputs([path!]);
  const cases = new Map<string, any>();
  const key: any[] = [];
  const bad = new Set<number>();
  for (const { out } of rows) if (out.failure || Object.values(out.arms).some((a: any) => a.failure)) bad.add(out.run);
  for (const { label, out } of rows)
    for (const [arm, a] of Object.entries(out.arms as Record<string, any>)) {
      key.push({ type: "arm", arm, run: out.run, used: !bad.has(out.run), failure: a.failure ?? out.failure ?? null, dropped: a.dropped ?? [], report: a.report, usage: a.usage, write: out.write, writer: label });
      if (bad.has(out.run)) continue;
      for (const s of a.stories) {
        const item = show(s);
        const id = hash(`${out.run} ${s.story_id} ${item} ${s.sources.map((x: any) => x.article_id).sort()}`);
        cases.set(id, { vars: { case: id, item, articles: plain(articlesText(runs.get(out.run)!, s.sources.map((x: any) => x.article_id))) } });
        key.push({ type: "story", arm, run: out.run, story: s.story_id, state: s.state, case: id, words: item.split(/\s+/).length, fields: lines(s) });
      }
    }
  writeFileSync(`${HERE}audit-key.jsonl`, key.map((k) => `${JSON.stringify(k)}\n`).join(""));
  save("audit-cases.yaml", [...cases.values()].sort((a, b) => (a.vars.case < b.vars.case ? -1 : 1)));
  if (bad.size) console.log("left out:", [...bad].join(", "));
} else if (mode === "confirm") {
  const runs = loadRuns();
  const key = readFileSync(`${HERE}audit-key.jsonl`, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const story = new Map(key.filter((k) => k.type === "story").map((k) => [k.case, k]));
  const cases: any[] = [];
  let unknown = 0;
  for (const r of outputs([path!]))
    for (const [i, f] of (r.out?.faults ?? []).entries()) {
      const k = story.get(r.vars.case)!;
      const line = k.fields.find(([n]: any) => n === f.field) ?? k.fields.find(([, t]: any) => plain(t).includes(f.quote));
      if (!line) { unknown++; continue; }
      const cited = line[2].length ? line[2] : [...new Set([...r.vars.articles.matchAll(/^### (A\d+) \(/gm)].map((m: any) => m[1]))];
      cases.push({ vars: { case: `${r.vars.case}-${i}`, unit: `${r.vars.case} ${line[0]}`, size: f.size, field: line[0].split(" ")[0], text: plain(line[1]), objection: plain(f.objection), item: r.vars.item, articles: line[2].length ? plain(articlesText(runs.get(k.run)!, cited)) : r.vars.articles } });
    }
  save("confirm-cases.yaml", cases);
  console.log(`faults naming no field of the item: ${unknown}`);
} else throw new Error("usage: cases.ts calibrate | audit REPLAY.json | confirm AUDIT.json");

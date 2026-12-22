// usage: node cases.ts coherence|repair replay-results.json... -> judge-STAGE-cases.yaml and STAGE-key.jsonl (which arm is which)
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { articlesText, HERE, loadRuns, outputs, plain, writeCases, type Story } from "./lib.ts";

const [stage, ...paths] = process.argv.slice(2);
if ((stage !== "coherence" && stage !== "repair") || !paths.length) throw new Error("usage: cases.ts coherence|repair results.json...");
const runs = loadRuns();
const rows = outputs(paths).filter((r) => r.label.startsWith(`${stage}-`));
const arms = [...new Set(rows.map((r) => r.label))].sort();
const ids = [...new Set(rows.map((r) => Number(r.vars.run)))].sort((a, b) => a - b);
const cell = new Map<string, any>();
for (const r of rows) {
  const k = `${r.vars.run} ${r.label}`;
  if (cell.has(k)) throw new Error(`${k} is there twice: give one replay file, or one per run`);
  cell.set(k, r.out);
}
const fault = (o: any): string | undefined =>
  !o ? "no output" : (o.skipped ?? o.failure?.error ?? (o.artifact?.fault as string | undefined));
const key: Record<string, unknown>[] = [];
const cases: { sort: string; vars: Record<string, string> }[] = [];
// Order and id come from a hash, so neither tells the judge or a reader the arm.
const add = (seed: string, vars: Record<string, string>) => {
  const h = createHash("sha256").update(seed).digest("hex").slice(0, 10);
  cases.push({ sort: h, vars: { case: `c${h}`, ...Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, plain(v)])) } });
  return `c${h}`;
};
const used: number[] = [];
for (const run of ids) {
  const bad = arms.flatMap((a) => { const f = fault(cell.get(`${run} ${a}`)); return f ? [{ arm: a, fault: f }] : []; });
  if (bad.length) {
    // One arm's lost run would look like missed errors, so the run leaves every arm; the tally still counts the fault.
    key.push(...bad.map((b) => ({ type: "fault", run, ...b })));
    continue;
  }
  used.push(run);
  (stage === "coherence" ? coherence : repair)(run);
}

function segments(reason: string, field: string): string {
  const parts = reason.split(/(?:^|;\s+)(?=(?:headline|summary|why_it_matters|reporting_varies):)/).filter(Boolean);
  const mine = parts.filter((p) => p.startsWith(`${field}:`));
  return (mine.length ? mine : [reason]).join("; ");
}

function coherence(run: number) {
  const data = runs.get(run)!;
  const flags = new Map<string, { s: Story; field: string; angle?: string; by: { arm: string; objection: string }[] }>();
  for (const arm of arms)
    for (const r of cell.get(`${run} ${arm}`).artifact.results as any[]) {
      if (r.pass) continue;
      const s = data.stories.find((x) => x.story_id === r.story_id);
      if (!s) throw new Error(`run ${run}: no draft for ${r.story_id}`);
      const fields = r.failed_fields?.length ? r.failed_fields : ["whole_story"];
      for (const field of fields)
        for (const angle of field === "reporting_varies" ? (r.failed_angles as string[]) : [undefined]) {
          const k = `${r.story_id} ${field}${angle ? ` ${angle}` : ""}`;
          const f = flags.get(k) ?? { s, field, ...(angle ? { angle } : {}), by: [] };
          if (!f.by.some((b) => b.arm === arm)) f.by.push({ arm, objection: segments(r.reason, field) });
          flags.set(k, f);
        }
    }
  for (const [k, f] of flags) {
    const flagged = f.by.map((b) => b.arm);
    if (flagged.length === arms.length) {
      key.push({ type: "agreed", run, unit: k });
      continue;
    }
    const s = f.s;
    const item = `headline: ${s["headline"]}\nsummary: ${s["summary"]}${s["why_it_matters"] ? `\nwhy_it_matters: ${s["why_it_matters"]}` : ""}`;
    const angle = (s["reporting_varies"] as any[] | undefined)?.find((a) => a.article_id === f.angle);
    const text = f.angle ? `${angle?.source}: ${angle?.angle}` : f.field === "whole_story" ? item : s[f.field];
    if (!text || (f.angle && !angle)) throw new Error(`run ${run} ${k}: flagged a field the draft does not have`);
    const articles = articlesText(data, f.angle ? [f.angle] : s.sources.map((x) => x.article_id));
    for (const b of f.by)
      key.push({ type: "disputed", run, unit: k, arm: b.arm, flagged, case: add(`${run} ${k} ${b.arm}`, { field: f.field, text, objection: b.objection, item, articles }) });
  }
}

function repair(run: number) {
  const seen = new Map<string, string>();
  for (const arm of arms) {
    const o = cell.get(`${run} ${arm}`);
    for (const s of o.stories as any[]) {
      const status = o.artifact.results.find((r: any) => r.story_id === s.story_id)?.status ?? "missing";
      const fields = s.request.failed_fields as string[];
      const show = (x: Record<string, string>, f: string[]) => f.filter((k) => x[k]).map((k) => `${k}: ${x[k]}`).join("\n");
      const row = { type: "repair", run, unit: s.story_id, arm, status };
      if (status === "guard_failed" || status === "missing") {
        key.push({ ...row, case: null });
        continue;
      }
      const after = show(s.after, fields);
      const k = `${run} ${s.story_id} ${after}`;
      if (!seen.has(k))
        seen.set(k, add(k, { objection: s.request.reason, before: show(s.before, fields), after, rest: show(s.before, ["headline", "summary", "why_it_matters"].filter((f) => !fields.includes(f))), articles: articlesText(runs.get(run)!, s.article_ids) }));
      key.push({ ...row, case: seen.get(k) });
    }
  }
}

cases.sort((a, b) => (a.sort < b.sort ? -1 : 1));
const short = new Map(cases.map((c, i) => [c.vars["case"]!, `c${String(i + 1).padStart(3, "0")}`]));
for (const c of cases) c.vars["case"] = short.get(c.vars["case"]!)!;
for (const k of key) if (typeof k["case"] === "string") k["case"] = short.get(k["case"])!;
writeCases(`judge-${stage}-cases.yaml`, cases.map(({ vars }) => ({ vars })));
writeFileSync(`${HERE}${stage}-key.jsonl`, [{ type: "meta", arms, runs: used }, ...key].map((r) => `${JSON.stringify(r)}\n`).join(""));
const chars = cases.reduce((n, c) => n + Object.values(c.vars).join("").length, 0);
console.log(`${stage}: arms ${arms.join(", ")}; runs ${used.length} of ${ids.length}; cases ${cases.length}, mean ${Math.round(chars / (cases.length || 1))} characters`);
for (const f of key.filter((r) => r["type"] === "fault")) console.log("  left out:", JSON.stringify(f).slice(0, 300));

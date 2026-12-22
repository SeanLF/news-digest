// usage: node cases.ts replay-results.json... -> judge-cases.yaml (blind) and key.jsonl (which arm raised which case)
// ../repair-coherence/cases.ts judges only disputed fields and drops a run any arm failed; this rule needs every flag and keeps those runs.
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { articlesText, loadRuns, outputs, plain } from "../repair-coherence/lib.ts";
import { ARMS, OUT, RUNS } from "./rule.ts";

const paths = process.argv.slice(2);
if (!paths.length) throw new Error("usage: cases.ts replay-results.json...");
const data = loadRuns();
const cell = new Map<string, any>();
for (const r of outputs(paths)) {
  const k = `${r.vars.run} ${r.label}`;
  if (!ARMS.includes(r.label) || !RUNS.includes(Number(r.vars.run))) throw new Error(`not part of this test: ${k}`);
  if (cell.has(k)) throw new Error(`${k} is there twice: a failed call counts, it is not replayed`);
  cell.set(k, r);
}
const absent = RUNS.flatMap((run) => ARMS.filter((a) => !cell.has(`${run} ${a}`)).map((a) => `${run} ${a}`));
if (absent.length) throw new Error(`the replay is not complete: ${absent.join(", ")}`);

const mine = (reason: string, field: string): string => {
  const parts = reason.split(/(?:^|;\s+)(?=(?:headline|summary|why_it_matters|reporting_varies):)/).filter((p) => p.startsWith(`${field}:`));
  return parts.length ? parts.join("; ") : reason;
};
const key: Record<string, unknown>[] = [];
const cases: { sort: string; key: Record<string, unknown>; vars: Record<string, string> }[] = [];
for (const run of RUNS)
  for (const arm of ARMS) {
    const { out, error } = cell.get(`${run} ${arm}`);
    const fault = !out ? (error ?? "no output") : (out.skipped ?? out.failure?.error ?? (out.artifact ? undefined : "no report"));
    if (fault) {
      key.push({ type: "fault", run, arm, fault });
      continue;
    }
    const d = data.get(run)!;
    const seen = new Set<string>();
    for (const r of (out.artifact.results as any[]).filter((x) => !x.pass)) {
      const s = d.stories.find((x) => x.story_id === r.story_id);
      if (!s) throw new Error(`run ${run}: no draft for ${r.story_id}`);
      for (const field of (r.failed_fields?.length ? r.failed_fields : ["whole_story"]) as string[])
        for (const angle of field === "reporting_varies" ? (r.failed_angles as string[]) : [undefined]) {
          const unit = `${r.story_id} ${field}${angle ? ` ${angle}` : ""}`;
          if (seen.has(unit)) continue;
          seen.add(unit);
          const item = `headline: ${s["headline"]}\nsummary: ${s["summary"]}${s["why_it_matters"] ? `\nwhy_it_matters: ${s["why_it_matters"]}` : ""}`;
          const a = (s["reporting_varies"] as any[] | undefined)?.find((x) => x.article_id === angle);
          const text = angle ? a && `${a.source}: ${a.angle}` : field === "whole_story" ? item : s[field];
          const flag = { type: "flag", run, unit, arm };
          if (!text) {
            key.push({ ...flag, case: null });
            continue;
          }
          const articles = articlesText(d, angle ? [angle] : s.sources.map((x) => x.article_id));
          const vars = { field, text, objection: mine(r.reason, field), item, articles };
          cases.push({
            sort: createHash("sha256").update(`${run} ${unit} ${arm}`).digest("hex"),
            key: flag,
            vars: Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, plain(v)])),
          });
        }
    }
  }
cases.sort((a, b) => (a.sort < b.sort ? -1 : 1));
const id = (i: number) => `c${String(i + 1).padStart(3, "0")}`;
key.push(...cases.map((c, i) => ({ ...c.key, case: id(i) })));
writeFileSync(`${OUT}judge-cases.yaml`, JSON.stringify(cases.map((c, i) => ({ vars: { case: id(i), ...c.vars } })), null, 1));
writeFileSync(`${OUT}key.jsonl`, key.map((r) => `${JSON.stringify(r)}\n`).join(""));
console.log(`${cases.length} cases, so ${cases.length * 3} judge calls`);
for (const a of ARMS) console.log(`  ${a}: ${key.filter((k) => k["type"] === "flag" && k["arm"] === a).length} fields flagged`);
for (const f of key.filter((k) => k["type"] === "fault")) console.log("  FAILED CALL", JSON.stringify(f).slice(0, 300));

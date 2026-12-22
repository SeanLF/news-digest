// usage: node tally.ts calibrate results.json | node tally.ts coherence|repair judge-results.json
import { jsonl, outputs } from "./lib.ts";

const [what, ...paths] = process.argv.slice(2);
const answers = outputs(paths);
const errors = answers.filter((a) => !a.out).length;
console.log(`${answers.length} judge calls, ${errors} without an answer, $${answers.reduce((n, a) => n + a.cost, 0).toFixed(2)}`);
const REPS = 3;
const MIN_GAP = 2;

if (what === "calibrate") {
  const hit = (a: any): boolean => {
    const { known } = a.vars;
    const v = a.out;
    if (!v) return false;
    if (known === "right" || known === "wrong") return v.verdict === known;
    return { good: v.fixed && !v.new_unsupported.length && !v.lost.length, unfixed: !v.fixed, added: v.new_unsupported.length > 0, lost: v.lost.length > 0 }[known as string]!;
  };
  const good = (a: any) => a.vars.known === "good" || a.vars.known === "wrong";
  let trusted = true;
  for (const [name, set] of [["nothing wrong with the text", answers.filter(good)], ["a planted fault", answers.filter((a) => !good(a))]] as const) {
    const n = set.filter(hit).length;
    trusted &&= set.length >= 20 && n / set.length >= 0.9;
    console.log(`${name}: ${n}/${set.length} correct`);
  }
  for (const a of answers.filter((x) => !hit(x))) console.log(`  missed ${a.vars.case} known ${a.vars.known} (${a.vars.kind}): ${JSON.stringify(a.out)?.slice(0, 260)}`);
  console.log(trusted ? "judge trusted (at least 90% on both)" : "judge NOT trusted: stop");
  process.exit(trusted ? 0 : 1);
}
if (what !== "coherence" && what !== "repair") throw new Error("usage: tally.ts calibrate|coherence|repair results.json");

const votes = new Map<string, any[]>();
for (const a of answers) if (a.out) votes.set(a.vars.case, [...(votes.get(a.vars.case) ?? []), a.out]);
const [meta, ...key] = jsonl(`${what}-key.jsonl`);
const cases = new Set(key.map((k) => k.case).filter(Boolean));
const short = [...cases].filter((c) => (votes.get(c)?.length ?? 0) < REPS);
const stray = [...votes.keys()].filter((c) => !cases.has(c));
if (stray.length) throw new Error(`answers for cases the key does not have (another cases.ts run, or promptfoo redacted the id): ${stray.slice(0, 5).join(", ")}`);
const most = (c: string, f: (v: any) => boolean) => { const v = votes.get(c) ?? []; return v.filter(f).length * 2 > v.length; };
const split = [...cases].filter((c) => new Set((votes.get(c) ?? []).map((v) => (what === "coherence" ? v.verdict : `${v.fixed} ${v.new_unsupported.length > 0} ${v.lost.length > 0}`))).size > 1).length;
const arms: string[] = meta.arms;
const controls = arms.filter((a) => a.includes("-55"));
const candidates = arms.filter((a) => !a.includes("-55"));
console.log(`runs ${meta.runs.length}; cases ${cases.size}, judge split on ${split}; cases short of ${REPS} answers ${short.length}`);
for (const f of key.filter((k) => k.type === "fault")) console.log(`  FAULT ${f.arm} run ${f.run}: ${String(f.fault).slice(0, 160)}`);

const count: Record<string, Record<string, number>> = {};
const bump = (metric: string, arm: string, by = 1) => { (count[metric] ??= Object.fromEntries(arms.map((a) => [a, 0])))[arm]! += by; };
let decide: string[];
if (what === "coherence") {
  decide = ["missed errors", "false drops"];
  for (const m of ["fields flagged", ...decide, "right field, wrong reason"]) arms.forEach((a) => bump(m, a, 0));
  const units = Map.groupBy(key.filter((k) => k.type === "disputed"), (k) => `${k.run} ${k.unit}`);
  const agreed = key.filter((k) => k.type === "agreed").length;
  for (const a of arms) bump("fields flagged", a, agreed);
  let real = 0;
  for (const rows of units.values()) {
    const right = new Set(rows.filter((r) => most(r.case, (v) => v.verdict === "right")).map((r) => r.arm));
    if (right.size) real++;
    for (const a of arms) {
      const flagged = rows[0]!.flagged.includes(a);
      if (flagged) bump("fields flagged", a);
      if (right.size && !flagged) bump("missed errors", a);
      if (!right.size && flagged) bump("false drops", a);
      if (right.size && flagged && !right.has(a)) bump("right field, wrong reason", a);
    }
  }
  console.log(`fields every arm flagged (not judged): ${agreed}; disputed fields: ${units.size}, a real error in ${real}`);
  for (let i = 0; i < arms.length; i++) for (let j = i + 1; j < arms.length; j++)
    console.log(`  ${arms[i]} against ${arms[j]}: ${[...units.values()].filter((r) => r[0]!.flagged.includes(arms[i]) !== r[0]!.flagged.includes(arms[j])).length} fields differ`);
} else {
  decide = ["stories with a defect", "adds an unsupported claim"];
  for (const m of ["stories", ...decide, "fault not fixed", "loses a supported fact", "no usable patch", "recheck fails it (5.5)"]) arms.forEach((a) => bump(m, a, 0));
  for (const r of key.filter((k) => k.type === "repair")) {
    bump("stories", r.arm);
    if (r.status === "recheck_failed") bump("recheck fails it (5.5)", r.arm);
    const d = r.case
      ? { "fault not fixed": most(r.case, (v) => !v.fixed), "adds an unsupported claim": most(r.case, (v) => v.new_unsupported.length > 0), "loses a supported fact": most(r.case, (v) => v.lost.length > 0) }
      : { "no usable patch": true };
    for (const [m, yes] of Object.entries(d)) if (yes) bump(m, r.arm);
    if (Object.values(d).some(Boolean)) bump("stories with a defect", r.arm);
  }
}
console.log(["".padEnd(28), ...arms.map((a) => a.padStart(20))].join(""));
for (const [m, by] of Object.entries(count)) console.log([m.padEnd(28), ...arms.map((a) => String(by[a]).padStart(20))].join(""));

if (short.length || controls.length !== 2) {
  console.log(`no decision: ${short.length ? "finish the judge run first" : `the floor needs two 5.5 arms, here ${controls.length}`}`);
  process.exit(1);
}
for (const c of candidates) {
  const results = decide.map((m) => {
    const [lo, hi] = controls.map((a) => count[m]![a]!).sort((x, y) => x - y) as [number, number];
    const gap = Math.max(hi - lo, MIN_GAP);
    const n = count[m]![c]!;
    const r = n > hi + gap ? "worse" : n > hi ? "unclear" : n < lo - gap ? "better" : "no worse";
    console.log(`${c}, ${m}: ${n} against ${lo}-${hi}, floor ${gap}: ${r}`);
    return r;
  });
  const faults = key.some((k) => k.type === "fault" && k.arm === c);
  const verdict = faults || results.includes("worse") ? "FAIL" : results.includes("unclear") ? "UNCLEAR" : "PASS";
  console.log(`${c}: ${verdict}${faults ? " (a replay call failed)" : ""}`);
}

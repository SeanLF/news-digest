// usage: node tally.ts judge-results.json... (a second file only fills cases the first left short)
import { readFileSync } from "node:fs";
import { outputs } from "../repair-coherence/lib.ts";
import { ALLOWANCE_PCT, ARMS, FLOOR, FOUND_PCT, MIN_RUNS, OUT, REPS, RUNS, TODAY, VARIANTS } from "./rule.ts";

const key = readFileSync(`${OUT}key.jsonl`, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const answers = outputs(process.argv.slice(2));
const votes = new Map<string, string[]>();
for (const a of answers) if (a.out) votes.set(a.vars.case, [...(votes.get(a.vars.case) ?? []), a.out.verdict]);
const flags = key.filter((k) => k.type === "flag");
const cases = new Set<string>(flags.map((f) => f.case).filter(Boolean));
const stray = [...votes.keys()].filter((c) => !cases.has(c));
if (stray.length) throw new Error(`answers for cases the key does not have: ${stray.slice(0, 5).join(", ")}`);
const short = [...cases].filter((c) => (votes.get(c)?.length ?? 0) < REPS);
const judged = (c: string) => (votes.get(c) ?? []).slice(0, REPS);
// A flag on a field the draft does not have (case null) is false without a judge.
const upheld = (f: any): boolean => f.case !== null && judged(f.case).filter((v) => v === "right").length * 2 > REPS;
const failed = (arm: string) => key.filter((k) => k.type === "fault" && k.arm === arm).map((k) => k.run as number);

const lost = new Set([...FLOOR, TODAY].flatMap(failed));
const kept = RUNS.filter((r) => !lost.has(r));
const count = (arm: string, runs: number[]) => {
  const mine = flags.filter((f) => f.arm === arm && runs.includes(f.run));
  const real = mine.filter(upheld).length;
  return { flagged: mine.length, real, wrong: mine.length - real };
};
console.log(`${answers.length} judge calls, $${answers.reduce((n, a) => n + a.cost, 0).toFixed(2)}; ${cases.size} cases, ${short.length} short of ${REPS} answers, judge split on ${[...cases].filter((c) => new Set(judged(c)).size > 1).length}`);
for (const f of key.filter((k) => k.type === "fault")) console.log(`  FAILED CALL ${f.arm} run ${f.run}: ${String(f.fault).slice(0, 160)}`);
if (lost.size) console.log(`  runs left out of every arm, a reference arm failed there: ${[...lost].join(", ")}`);

if (short.length || kept.length < MIN_RUNS) {
  console.log(`no decision: ${short.length ? "finish the judge run first" : `only ${kept.length} runs left, ${MIN_RUNS} needed`}`);
  process.exit(1);
}
const at = (f: any) => `${f.run} ${f.unit}`;
const realOf = (arm: string) => new Set(flags.filter((f) => f.arm === arm && kept.includes(f.run) && upheld(f)).map(at));
const anyReal = new Set(ARMS.flatMap((a) => [...realOf(a)]));
console.log(["arm".padEnd(12), "flagged", "real", "false", "of those, on a field with another real fault", "real errors of 56-today not found"].join("  "));
for (const a of ARMS) {
  const c = count(a, kept);
  const wrongReason = flags.filter((f) => f.arm === a && kept.includes(f.run) && !upheld(f) && anyReal.has(at(f))).length;
  console.log([a.padEnd(12), c.flagged, c.real, c.wrong, wrongReason, [...realOf(TODAY)].filter((u) => !realOf(a).has(u)).length].join("  "));
}

const falseFlags = (arm: string) => {
  // Only the runs the arm finished: a failed call must not look like a run without false flags.
  const runs = kept.filter((r) => !failed(arm).includes(r));
  const c = count(arm, runs);
  const floor = Math.max(...FLOOR.map((a) => count(a, runs).wrong));
  const ok = (c.wrong - floor) * 100 <= ALLOWANCE_PCT * c.flagged;
  console.log(`${arm}: false flags ${c.wrong}, limit ${(floor + (ALLOWANCE_PCT * c.flagged) / 100).toFixed(2)} (${floor} + ${ALLOWANCE_PCT}% of ${c.flagged}): ${ok ? "within" : "OVER"}`);
  return ok;
};
const reference = count(TODAY, kept).real;
if (!reference) {
  console.log("no decision: 56-today found no real error to compare with");
  process.exit(1);
}
const todayOk = falseFlags(TODAY);
console.log(`  (for reference: today's prompt on 5.6 ${todayOk ? "is within the limit here, so a variant is not needed" : "is over the limit here too"})`);
for (const v of VARIANTS) {
  const quiet = falseFlags(v);
  const found = count(v, kept).real;
  const finds = found * 100 >= FOUND_PCT * reference;
  console.log(`${v}: real errors ${found}, needs ${FOUND_PCT}% of ${reference}: ${finds ? "enough" : "TOO FEW"}`);
  const why = [...(quiet ? [] : ["false flags"]), ...(finds ? [] : ["lost errors"])];
  console.log(`${v}: ${why.length ? `FAIL (${why.join(", ")})` : "PASS"}`);
}

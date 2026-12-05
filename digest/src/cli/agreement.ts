import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ControlEntry } from "../gate/control-cache.ts";
import { judgeReport } from "../gate/judge-report.ts";

const [fixture, clean, control, reps, out] = process.argv.slice(2);
if (!fixture || !clean || !control || !reps)
  throw new Error(
    "usage: agreement <fixture-dir> <clean results.json> <control.json from control settle> <reps asked for> [report.json]",
  );
const read = (f: string): unknown => JSON.parse(readFileSync(f, "utf8"));
const { must_know } = read(join(fixture, "inputs", "selections.json")) as { must_know: unknown[] };
const report = judgeReport(read(clean), read(control) as Record<string, ControlEntry>, must_know.length, Number(reps));
const text = JSON.stringify(report, null, 2);
if (out) writeFileSync(out, `${text}\n`);
console.log(text);
if (report.verdict === "incomplete") {
  console.error(`judges: reps missing (${JSON.stringify(report.incomplete)}); rerun with RESUME=1 to finish them`);
  process.exit(1);
}
if (report.verdict !== "pass") {
  console.error("judges: the negative control failed, so no score from this run counts");
  process.exit(1);
}

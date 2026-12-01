import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ControlEntry } from "../gate/control-cache.js";
import { judgeReport } from "../gate/judge-report.js";

const [fixture, clean, control, out] = process.argv.slice(2);
if (!fixture || !clean || !control)
  throw new Error(
    "usage: agreement <fixture-dir> <clean results.json> <control.json from control settle> [report.json]",
  );
const read = (f: string): unknown => JSON.parse(readFileSync(f, "utf8"));
const { must_know } = read(join(fixture, "inputs", "selections.json")) as { must_know: unknown[] };
const report = judgeReport(read(clean), read(control) as Record<string, ControlEntry>, must_know.length);
const text = JSON.stringify(report, null, 2);
if (out) writeFileSync(out, `${text}\n`);
console.log(text);
if (report.verdict !== "pass") {
  console.error("judges: the negative control failed, so no score from this run counts");
  process.exit(1);
}

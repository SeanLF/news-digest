import { appendFileSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import type { ControlEntry } from "../gate/control-cache.js";
import { ledgerLine } from "../gate/ledger.js";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    eval: { type: "string" },
    config: { type: "string" },
    sha: { type: "string" },
    verdict: { type: "string" },
    note: { type: "string" },
    control: { type: "string" },
    out: { type: "string", default: "../evals/results/ledger.jsonl" },
  },
});
if (!values.eval || !values.config || !values.sha || !positionals.length) {
  console.error(
    "usage: ledger --eval NAME --config FILE --sha SHA [--verdict V] [--note TEXT] [--control control.json] [--out FILE] results.json...",
  );
  process.exit(2);
}
const docs = positionals.map((f): unknown => JSON.parse(readFileSync(f, "utf8")));
const control = values.control
  ? (JSON.parse(readFileSync(values.control, "utf8")) as Record<string, ControlEntry>)
  : undefined;
const line = ledgerLine(docs, {
  eval: values.eval,
  config: values.config,
  sha: values.sha,
  ...(values.verdict ? { verdict: values.verdict } : {}),
  ...(values.note ? { note: values.note } : {}),
  ...(control ? { controls: Object.fromEntries(Object.entries(control).map(([j, c]) => [j, c.source])) } : {}),
});
appendFileSync(values.out, line);
process.stdout.write(`ledger: ${line}`);

import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { parse } from "yaml";
import {
  JUDGE_PACKAGES,
  judgeKey,
  judgeProviders,
  parseControlLines,
  planControls,
  providerFilter,
  settleControls,
  type ControlPlan,
} from "../gate/control-cache.js";
import { repsByJudge } from "../gate/judge-report.js";
import type { Plant } from "../gate/plant.js";
import type { JudgeVerdict } from "../gate/verdict.js";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    config: { type: "string", default: "gate/judges.yaml" },
    fixtures: { type: "string", default: "../evals/fixtures/gate" },
    fixture: { type: "string" },
    reps: { type: "string", default: "3" },
    providers: { type: "string" },
    force: { type: "boolean", default: false },
    packages: { type: "string", default: "../evals/node_modules" },
    pin: { type: "string", multiple: true, default: [] },
    controls: { type: "string", default: "../evals/results/controls.jsonl" },
    plan: { type: "string" },
    planted: { type: "string" },
    sha: { type: "string" },
    out: { type: "string" },
  },
});

const read = (f: string) => readFileSync(f, "utf8");
const lines = () => (existsSync(values.controls) ? parseControlLines(read(values.controls)) : []);
const usage = () => {
  console.error(
    "usage: control plan --fixture DAY [--reps N] [--providers RE] [--force] [--pin name=version...] --out plan.json\n" +
      "       control settle --plan plan.json [--planted results.json] --sha SHA --out control.json",
  );
  process.exit(2);
};

function plan(): void {
  if (!values.fixture || !values.out) usage();
  const fixture = values.fixture!;
  const configText = read(values.config);
  const gate = dirname(values.config);
  const prompts = ((parse(configText) as { prompts?: unknown[] }).prompts ?? [])
    .filter((p): p is string => typeof p === "string" && p.startsWith("file://"))
    .map((p) => p.slice("file://".length));
  const planted = join(values.fixtures, fixture, "planted");
  const files: Record<string, string> = {
    [values.config]: configText,
    [join(gate, "rubric.md")]: read(join(gate, "rubric.md")),
    ...Object.fromEntries(prompts.map((p) => [p, read(join(gate, p))])),
    [`${fixture}/planted/plants.json`]: read(join(planted, "plants.json")),
    [`${fixture}/planted/digest.html`]: read(join(planted, "digest.html")),
  };
  const pins = Object.fromEntries(values.pin.map((p) => p.split("=", 2) as [string, string]));
  const packages = new Set(Object.values(JUDGE_PACKAGES).flat());
  const versions: Record<string, string> = { ...pins };
  for (const name of packages) {
    const manifest = join(values.packages, name, "package.json");
    if (!versions[name] && existsSync(manifest))
      versions[name] = (JSON.parse(read(manifest)) as { version: string }).version;
  }
  const filter = values.providers ? new RegExp(values.providers) : undefined;
  const providers = judgeProviders(configText).filter((p) => !filter || filter.test(p.id) || filter.test(p.label));
  const keys = Object.fromEntries(providers.map((p) => [p.label, judgeKey({ provider: p, files, versions, fixture })]));
  const result = planControls({
    judges: providers.map((p) => p.label),
    keys,
    lines: lines(),
    reps: Number(values.reps),
    force: values.force,
    fixture,
  });
  writeFileSync(values.out!, `${JSON.stringify(result, null, 2)}\n`);
  const tag = createHash("sha256")
    .update(
      JSON.stringify(
        Object.keys(keys)
          .toSorted()
          .map((k) => [k, keys[k]]),
      ),
    )
    .digest("hex")
    .slice(0, 12);
  console.log(tag);
  console.log(result.need.length ? providerFilter(result.need) : "");
  for (const [judge, hit] of Object.entries(result.cached))
    console.error(`control: ${judge} relies on its passing control of ${hit.date} (${hit.sha}, ${hit.fixture})`);
  for (const judge of result.need) console.error(`control: ${judge} runs the planted control on ${fixture}`);
}

function settle(): void {
  if (!values.plan || !values.sha || !values.out) usage();
  const p = JSON.parse(read(values.plan!)) as ControlPlan;
  const { plants } = JSON.parse(read(join(values.fixtures, p.fixture, "planted", "plants.json"))) as {
    plants: Plant[];
  };
  const fresh = values.planted
    ? repsByJudge(JSON.parse(read(values.planted)))
    : new Map<string, (JudgeVerdict[] | null)[]>();
  const date = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const meta = { date, sha: values.sha!, ...(values.planted ? { results: `data/${basename(values.planted)}` } : {}) };
  const { control, lines: fresher } = settleControls(p, fresh, plants, meta);
  for (const l of fresher) appendFileSync(values.controls, `${JSON.stringify(l)}\n`);
  writeFileSync(values.out!, `${JSON.stringify(control, null, 2)}\n`);
}

const [cmd] = positionals;
if (cmd === "plan") plan();
else if (cmd === "settle") settle();
else usage();

// usage: node check.ts -> the variants load as production loads them, and cases.ts and tally.ts give the right verdict on made-up results. No model call.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildInlineGrepBody, buildReadLoopBody } from "../../../../digest/src/render/model/coherence.ts";
import { parseAgentSpec, renderBody } from "../../../../digest/src/runner/prompt.ts";
import { loadRuns } from "../repair-coherence/lib.ts";
import { ARMS, RUNS } from "./rule.ts";

const HERE = new URL("./", import.meta.url).pathname;
const load = (p: string) => parseAgentSpec(readFileSync(p, "utf8"));
const contract = (body: string) => body.slice(body.indexOf("**Output schema"), body.indexOf("**Rules:**"));
const today = load(`${HERE}../../../../digest/agents/coherence.md`);
for (const v of ["precise", "lean"]) {
  const spec = load(`${HERE}agents-${v}/coherence.md`);
  assert.deepEqual({ ...spec, body: "" }, { ...today, body: "" });
  const sent = renderBody(buildReadLoopBody(spec.body), "2026-11-20");
  assert.ok(sent.includes("Reply with the JSON object and nothing else") && !sent.includes("Write tool") && !sent.includes("/app/data"));
  buildInlineGrepBody(spec.body, "/in");
  const same = contract(today.body).replace("bindings your probes extracted from the headline", "bindings in the headline");
  assert.equal(contract(spec.body), v === "lean" ? same : contract(today.body));
  console.log(`ok  agents-${v} loads; output contract kept`);
}

const data = loadRuns();
const units = RUNS.flatMap((run) => data.get(run)!.stories.flatMap((s) => ["headline", "summary"].map((field) => ({ run, id: s.story_id, field }))));
const angle = RUNS.flatMap((run) => data.get(run)!.stories.flatMap((s) => ((s["reporting_varies"] ?? []) as any[]).slice(0, 1).map((a) => ({ run, id: s.story_id, a: a.article_id as string }))))[0]!;
type Plan = Record<string, [real: number, wrong: number]>;
type Failed = Record<string, number[]>;
const BASE: Plan = { "55-a": [10, 0], "55-b": [12, 1], "56-today": [40, 4], "56-precise": [38, 3], "56-lean": [36, 2] };

function scenario(name: string, want: RegExp[], o: { plan?: Plan; failed?: Failed; first?: (a: any[]) => any[]; second?: boolean; code?: number } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "precision-"));
  try {
    const plan = { ...BASE, ...o.plan };
    const rows = ARMS.flatMap((arm) => {
      const [real, wrong] = plan[arm]!;
      // Real errors sit on the first units, false flags from the end, spread over the runs.
      const n = units.length;
      const pick = (i: number) => units[(i * 29) % n]!;
      const chosen = [...Array(real).keys()].map((i) => ({ ...pick(i), v: "right" })).concat([...Array(wrong).keys()].map((i) => ({ ...pick(n - 1 - i), v: "wrong" })));
      return RUNS.map((run) => {
        if (o.failed?.[arm]?.includes(run)) return { provider: { label: arm }, vars: { run }, response: { output: JSON.stringify({ artifact: null, failure: { error: "made-up failure" } }) } };
        const results = data.get(run)!.stories.map((s) => {
          const mine = chosen.filter((c) => c.run === run && c.id === s.story_id);
          return mine.length ? { story_id: s.story_id, pass: false, failed_fields: mine.map((m) => m.field), reason: mine.map((m) => `${m.field}: made up, ${m.v}`).join("; ") } : { story_id: s.story_id, pass: true, reason: "" };
        });
        return { provider: { label: arm }, vars: { run }, response: { output: JSON.stringify({ artifact: { results } }) } };
      });
    });
    const file = (f: string, r: unknown[]) => { writeFileSync(join(dir, f), JSON.stringify({ results: { results: r } })); return join(dir, f); };
    const env = { ...process.env, OUT_DIR: `${dir}/` };
    execFileSync("node", [`${HERE}cases.ts`, file("replay.json", rows)], { env });
    const cases = JSON.parse(readFileSync(join(dir, "judge-cases.yaml"), "utf8")) as { vars: Record<string, string> }[];
    for (const c of cases) assert.ok(!ARMS.some((a) => JSON.stringify(Object.keys(c.vars)).includes(a) || c.vars["objection"]!.includes(a)));
    const answers = cases.flatMap(({ vars }) => {
      const verdict = /made up, right/.test(vars["objection"]!) ? "right" : "wrong";
      const other = verdict === "right" ? "wrong" : "right";
      return [verdict, verdict, other].map((v) => ({ provider: { label: "opus" }, vars, cost: 0, response: { output: { verdict: v } } }));
    });
    const files = [file("judge.json", o.first ? o.first(answers) : answers), ...(o.second ? [file("judge2.json", answers)] : [])];
    const r = spawnSync("node", [`${HERE}tally.ts`, ...files], { env, encoding: "utf8" });
    const text = r.stdout + r.stderr;
    assert.equal(r.status, o.code ?? 0, text);
    for (const w of want) assert.match(text, w, `${name}\n${text}`);
    if (o.code) assert.doesNotMatch(text, /PASS|FAIL \(/);
    console.log(`ok  ${name}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
// precise: 3 false of 41 flags, limit 1 + 2.05. lean: 36 of 40 real errors, exactly 90%.
scenario("both variants pass, at the edge of each limit", [/56-precise: PASS/, /56-lean: PASS/, /56-today: false flags 4, limit 3\.20 .*OVER/]);
scenario("too many false flags fails, the other variant still passes", [/56-precise: FAIL \(false flags\)/, /56-lean: PASS/], { plan: { "56-precise": [38, 4] } });
scenario("lost errors fails, one under 90%", [/56-lean: FAIL \(lost errors\)/, /56-precise: PASS/], { plan: { "56-lean": [35, 0] } });
scenario("both at once", [/56-lean: FAIL \(false flags, lost errors\)/], { plan: { "56-lean": [20, 9] } });
scenario("a missing judge answer: no decision", [/no decision: finish the judge run/], { first: (a) => a.slice(1), code: 1 });
scenario("no judge answers at all: no decision", [/no decision/], { first: () => [], code: 1 });
scenario("a judge call with an error is a missing answer", [/no decision/], { first: (a) => a.map((x, i) => (i === 5 ? { ...x, error: "made up", response: undefined } : x)), code: 1 });
scenario("a second judge file fills the gap", [/56-precise: PASS/, /0 short/], { first: (a) => a.slice(1), second: true });
scenario("a variant's failed runs lose their errors", [/FAILED CALL 56-lean/, /56-lean: FAIL \(lost errors\)/], { plan: { "56-lean": [40, 0] }, failed: { "56-lean": [340, 341, 342, 343] } });
scenario("a reference arm's failed run leaves every arm", [/left out of every arm.*: 345/, /56-precise: (PASS|FAIL)/], { failed: { "56-today": [345] } });
scenario("three failed reference runs: no decision", [/no decision: only 11 runs left/], { failed: { "55-a": [345, 346], "55-b": [347] }, code: 1 });

const dir = mkdtempSync(join(tmpdir(), "precision-"));
try {
  const run = (rows: unknown[]) => {
    writeFileSync(join(dir, "r.json"), JSON.stringify({ results: { results: rows } }));
    return spawnSync("node", [`${HERE}cases.ts`, join(dir, "r.json")], { env: { ...process.env, OUT_DIR: `${dir}/` }, encoding: "utf8" });
  };
  const all = ARMS.flatMap((arm) => RUNS.map((r) => ({ provider: { label: arm }, vars: { run: r }, response: { output: { artifact: { results: arm === "56-lean" && r === angle.run ? [{ story_id: angle.id, pass: false, failed_fields: ["reporting_varies"], failed_angles: [angle.a], reason: "reporting_varies: made up" }] : [] } } } })));
  assert.match(run(all.slice(1)).stderr, /the replay is not complete: 340 55-a/);
  assert.equal(run(all).status, 0);
  const [c, ...rest] = JSON.parse(readFileSync(join(dir, "judge-cases.yaml"), "utf8"));
  assert.equal(rest.length, 0);
  assert.equal(c.vars.articles.match(/^### A\d+ /gm).length, 1);
  console.log("ok  an incomplete replay is refused; an angle is judged against its one article");
} finally {
  rmSync(dir, { recursive: true, force: true });
}

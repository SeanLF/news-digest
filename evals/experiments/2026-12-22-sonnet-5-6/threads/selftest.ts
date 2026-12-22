// usage: node --import ./deps.ts selftest.ts  -> cases.ts and tally.py on made-up replays and judge answers, no model call.
// The replays are production's stored threads of runs 382-393 copied to each arm; faults are then planted in the judge's answers.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

const HERE = import.meta.dirname;
const data = readFileSync(`${HERE}/data.jsonl`, "utf8").split("\n").map((l) => l.replace(/^\x01|\x01$/g, "")).filter(Boolean).map((l) => JSON.parse(l));
const CODE = ["agents/thread-link.md", "agents/thread-synthesis.md", "agents/thread-audit.md", "src/activities/threads.ts", "src/threads/link.ts", "src/threads/synthesis.ts", "src/threads/store.ts", "src/threads/text.ts"];
const code = (read: (f: string) => string) => createHash("sha256").update(CODE.map(read).join("\0")).digest("hex").slice(0, 12);
const MAIN = code((f) => readFileSync(`${HERE}/../../../../digest/${f}`, "utf8"));
const PROD = code((f) => execFileSync("git", ["show", `00e7e9eb:digest/${f}`], { cwd: HERE, encoding: "utf8" }));
const TOPIC = code((f) => execFileSync("git", ["show", `${process.env["TOPIC_REF"] ?? "fix/thread-topic"}:digest/${f}`], { cwd: HERE, encoding: "utf8" }));
assert.equal(new Set([MAIN, PROD, TOPIC]).size, 3);
const ARMS = ["main-a", "main-b", "prod-a", "prod-b"];
const TOPIC_ARMS = ["main-a", "main-b", "topic-a", "topic-b"];

function replay(arm: string, run: number): any {
  const trace = JSON.parse(data.find((d) => d.kind === "links" && d.run === run).content);
  const stories = trace.stories.map((s: any) => ({ label: s.label, article_ids: s.article_ids, proposed: s.proposed_thread, refused: s.refused, thread: s.outcome === "continued" ? s.proposed_thread : null }));
  const threads = stories.flatMap((s: any, i: number) => {
    const u = s.thread && data.find((d) => d.kind === "update" && d.run === run && d.thread === s.thread);
    if (!u?.content) return [];
    // Each arm words its facts its own way, so nothing is merged across arms.
    const whats_new = JSON.parse(u.content).whats_new.map((f: any) => ({ ...f, fact: `${f.fact} [${arm}]` }));
    return [{ thread: s.thread, story: i, whats_new, written: whats_new.length, audit_failed: false, off_thread: 0 }];
  });
  // prod-b does not link the first linked story: the one difference in links.
  const first = stories.findIndex((s: any) => s.thread);
  const lost = arm.endsWith("-b") && arm !== "main-b" && run === 382 ? first : -1;
  if (lost >= 0) stories[lost].thread = null;
  return { run, code: { main: MAIN, prod: PROD, topic: TOPIC }[arm.split("-")[0]!], failures: [], threads: threads.filter((t: any) => t.story !== lost), candidates: trace.candidates, stories, usage: { calls: 9, notOk: 0, costUsd: 0.02, models: ["claude-haiku-5-5"], efforts: [], ms: 1 } };
}

const dir = mkdtempSync(`${tmpdir()}/threads-selftest-`);
const file = (name: string, results: any[]) => { writeFileSync(`${dir}/${name}`, JSON.stringify({ results: { results } })); return `${dir}/${name}`; };
const sh = (cmd: string, ...args: string[]) => {
  const r = spawnSync(cmd, args, { cwd: HERE, encoding: "utf8", env: { ...process.env, THREADS_OUT: dir } });
  return { code: r.status, text: r.stdout + r.stderr };
};
const cases = (...paths: string[]) => sh("node", "--no-warnings", "--import", "./deps.ts", "cases.ts", "judge", ...paths);
const topicCases = (...paths: string[]) => sh("node", "--no-warnings", "--import", "./deps.ts", "cases.ts", "topic", ...paths);
const tally = (...args: string[]) => sh("python3", "tally.py", ...args);
type Edit = (o: any, arm: string, run: number) => any;
const replays = (name: string, edit: Edit = (o) => o, skip: (arm: string, run: number) => boolean = () => false, arms = ARMS) =>
  file(name, arms.flatMap((label) => Array.from({ length: 12 }, (_, i) => 382 + i).filter((run) => !skip(label, run)).map((run) => {
    const o = edit(replay(label, run), label, run);
    return { provider: { label }, vars: { run }, error: o ? undefined : "fetch failed", response: o ? { output: JSON.stringify(o) } : undefined };
  })));
const load = (name: string) => JSON.parse(readFileSync(`${dir}/${name}`, "utf8"));
// bad(arm, i): whether the i-th fact of an arm is judged unsupported.
function judge(name: string, bad: (arm: string, i: number) => boolean, drop = 0): string[] {
  const seen: Record<string, number> = {};
  const facts = load("judge-facts-cases.yaml").map((c: any) => ({
    vars: c.vars,
    response: { output: { verdicts: c.vars.facts.split("\n").map((l: string, i: number) => {
      const arm = /\[((?:main|prod|topic)-[ab])\]/.exec(l)![1]!;
      seen[arm] = (seen[arm] ?? 0) + 1;
      return { id: i + 1, evidence: "", supported: !bad(arm, seen[arm]!), this_story: true, already_known: false };
    }) } },
  }));
  // The judge agrees with the arms that linked the story.
  const key = readFileSync(`${dir}/key.jsonl`, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const links = load("judge-links-cases.yaml").map((c: any) => ({ vars: c.vars, response: { output: JSON.stringify({ evidence: "", threads: [key.find((k: any) => k.type === "link" && k.case === c.vars.case && k.linked).linked] }) } }));
  const thrice = (xs: any[]) => [...xs, ...xs, ...xs];
  return [file(`${name}-facts.json`, thrice(facts).slice(drop)), file(`${name}-links.json`, thrice(links))];
}
// fault(arm, i): what the i-th fact of an arm is judged to be.
function judgeTopic(name: string, fault: (arm: string, i: number) => "other" | "unsupported" | undefined, drop = 0): string {
  const seen: Record<string, number> = {};
  const rows = load("judge-topic-cases.yaml").map((c: any) => ({
    vars: c.vars,
    response: { output: { verdicts: c.vars.facts.split("\n").map((l: string, i: number) => {
      const arm = /\[((?:main|topic)-[ab])\]/.exec(l)![1]!;
      const f = fault(arm, (seen[arm] = (seen[arm] ?? 0) + 1));
      return { id: i + 1, evidence: "", supported: f !== "unsupported", this_story: f !== "other", already_known: false };
    }) } },
  }));
  return file(`${name}-topic.json`, [...rows, ...rows, ...rows].slice(drop));
}
const row = (text: string, name: string) => text.split("\n").find((l) => l.startsWith(name))!.slice(26).trim().split(/\s+/).map(Number);
const check = (name: string, f: () => void) => { f(); console.log(`ok  ${name}`); };

try {
  const base = replays("base.json");
  const made = cases(base);
  assert.equal(made.code, 0, made.text);
  check("equal arms pass, and each arm's planted errors are counted", () => {
    const t = tally("final", ...judge("same", (_, i) => i % 10 === 0));
    assert.match(t.text, /^PASS$/m);
    const [shown, errors, good] = ["facts shown", "fact errors", "good facts"].map((r) => row(t.text, r));
    for (const i of [0, 1, 2, 3]) { assert.equal(errors![i], Math.floor(shown![i]! / 10)); assert.equal(good![i]! + errors![i]!, shown![i]); }
    assert.deepEqual(row(t.text, "  missed thread"), [0, 0, 0, 1]);
  });
  check("the judge's files carry no arm, other than the marks this test wrote", () => {
    const text = readFileSync(`${dir}/judge-facts-cases.yaml`, "utf8").replace(/\[(main|prod)-[ab]\]/g, "") + readFileSync(`${dir}/judge-links-cases.yaml`, "utf8");
    assert.doesNotMatch(text, /(main|prod)-[ab]/);
  });
  check("more errors on main fail", () => assert.match(tally("final", ...judge("worse", (arm, i) => i % (arm.startsWith("main") ? 4 : 10) === 0)).text, /^FAIL$/m));
  check("more errors in production pass, as better", () => assert.match(tally("final", ...judge("better", (arm, i) => i % (arm.startsWith("prod") ? 4 : 20) === 0)).text, /^PASS: fewer fact errors/m));
  check("a few more errors on main are unclear", () => assert.match(tally("final", ...judge("few", (arm, i) => i <= (arm.startsWith("main") ? 4 : 0))).text, /^UNCLEAR$/m));
  check("one missing answer refuses a decision", () => {
    const t = tally("final", ...judge("short", () => false, 1));
    assert.equal(t.code, 1);
    assert.match(t.text, /no decision: 1 of/);
    assert.doesNotMatch(t.text, /PASS|FAIL|UNCLEAR/);
  });
  check("answers from another cases.ts run refuse a decision", () => {
    const paths = judge("stray", () => false);
    const doc = JSON.parse(readFileSync(paths[0]!, "utf8"));
    doc.results.results[0].vars.case = "f999";
    writeFileSync(paths[0]!, JSON.stringify(doc));
    assert.match(tally("final", ...paths).text, /no decision: answers for cases/);
  });
  check("a missing cell stops cases.ts", () => assert.match(cases(replays("hole.json", undefined, (a, r) => a === "prod-a" && r === 390)).text, /no result, replay these .*prod-a 390/));
  check("an image built from the other checkout stops cases.ts", () => assert.match(cases(replays("mixed.json", (o, a) => (a === "prod-a" ? { ...o, code: MAIN } : o))).text, /ran other thread code/));
  check("a call that never reached a model is no result, and counts as failed the second time", () => {
    const lost = replays("lost.json", (o, a, r) => (a === "main-a" && r === 383 ? null : o));
    assert.match(cases(lost).text, /no result, replay these .*main-a 383/);
    assert.equal(cases(lost, file("retry.json", [{ provider: { label: "main-a" }, vars: { run: 383 }, response: { output: JSON.stringify(replay("main-a", 383)) } }])).code, 0);
    const twice = cases(lost, file("again.json", [{ provider: { label: "main-a" }, vars: { run: 383 }, error: "fetch failed" }]));
    assert.match(twice.text, /FAILED main-a run 383: run: no model reached, twice/);
  });
  check("a result is never replaced", () => assert.match(cases(base, file("second.json", [{ provider: { label: "main-a" }, vars: { run: 383 }, response: { output: JSON.stringify(replay("main-a", 383)) } }])).text, /has two results/));
  const broken = (n: number, who: string): Edit => (o, a, r) => (a === who && r < 382 + n ? { ...o, failures: [{ step: "thread 1", error: "timeout", unreached: false }] } : o);
  check("one failed run on main leaves every arm and makes the result unclear", () => {
    const c = cases(replays("one.json", broken(1, "main-b")));
    assert.match(c.text, /runs used 11 of 12/);
    const t = tally("final", ...judge("one", () => false));
    assert.deepEqual(row(t.text, "failed runs"), [0, 1, 0, 0]);
    assert.match(t.text, /^UNCLEAR$/m);
  });
  check("two failed runs on main fail", () => { cases(replays("two.json", broken(2, "main-b"))); assert.match(tally("final", ...judge("two", () => false)).text, /^FAIL$/m); });
  check("failed runs in production do not count against main", () => { cases(replays("prod.json", broken(2, "prod-b"))); assert.match(tally("final", ...judge("prod", () => false)).text, /^PASS$/m); });
  check("four runs left out decide nothing", () => { cases(replays("four.json", broken(4, "prod-b"))); assert.match(tally("final", ...judge("four", () => false)).text, /^UNCLEAR$/m); });

  const both = replays("both.json", undefined, undefined, TOPIC_ARMS);
  const isTopic = (arm: string) => arm.startsWith("topic");
  const verdict = (name: string, fault: Parameters<typeof judgeTopic>[1]) => tally("topic", judgeTopic(name, fault)).text;
  const keyBefore = readFileSync(`${dir}/key.jsonl`, "utf8");
  const t0 = topicCases(both);
  assert.equal(t0.code, 0, t0.text);
  check("topic: has its own key and cases, and leaves main against production's alone", () => {
    assert.equal(readFileSync(`${dir}/key.jsonl`, "utf8"), keyBefore);
    assert.doesNotMatch(readFileSync(`${dir}/judge-topic-cases.yaml`, "utf8").replace(/\[(main|topic)-[ab]\]/g, ""), /(main|topic)-[ab]/);
    assert.match(tally("final", judgeTopic("cross", () => undefined)).text, /no decision: answers for cases/);
  });
  check("topic: a thread day linked differently is left out of all four arms", () => {
    assert.match(t0.text, /linked differently, left out: 1$/m);
    const shown = row(verdict("shown", () => undefined), "facts shown");
    assert.equal(new Set(shown).size, 1);
  });
  check("topic: equal arms show no gain", () => assert.match(verdict("t-same", (_, i) => (i % 20 === 0 ? "other" : undefined)), /^NO WORSE: no gain shown$/m));
  check("topic: fewer facts of another story is better", () => assert.match(verdict("t-better", (a, i) => (!isTopic(a) && i <= 3 ? "other" : undefined)), /^BETTER/m));
  check("topic: a fall of twice the allowance is not yet a gain", () => assert.match(verdict("t-edge", (a, i) => (!isTopic(a) && i <= 2 ? "other" : undefined)), /^NO WORSE/m));
  check("topic: a fall inside main's own spread is not a gain", () => assert.match(verdict("t-noise", (a, i) => (a === "main-a" && i <= 6 ? "other" : undefined)), /^NO WORSE/m));
  check("topic: fewer facts of another story but more unsupported ones is worse", () => assert.match(verdict("t-swap", (a, i) => (isTopic(a) ? (i <= 4 ? "unsupported" : undefined) : i <= 4 ? "other" : undefined)), /^WORSE$/m));
  check("topic: more facts of another story is worse", () => assert.match(verdict("t-worse", (a, i) => (isTopic(a) && i <= 3 ? "other" : undefined)), /^WORSE$/m));
  check("topic: one missing answer refuses a decision", () => assert.match(tally("topic", judgeTopic("t-short", () => undefined, 1)).text, /no decision: 1 of/));
  check("topic: saying less loses good facts and is worse", () => {
    const c = topicCases(replays("mute.json", (o, a) => (isTopic(a) ? { ...o, threads: o.threads.map((t: any) => ({ ...t, whats_new: t.whats_new.slice(0, 1) })) } : o), undefined, TOPIC_ARMS));
    assert.equal(c.code, 0, c.text);
    assert.match(verdict("t-mute", (a, i) => (!isTopic(a) && i <= 3 ? "other" : undefined)), /^WORSE$/m);
  });
  check("topic: a failed topic run is not main's, and two of them are worse", () => {
    topicCases(replays("t-one.json", broken(1, "topic-a"), undefined, TOPIC_ARMS));
    assert.match(verdict("t-one", () => undefined), /^UNCLEAR$/m);
    topicCases(replays("t-two.json", broken(2, "topic-a"), undefined, TOPIC_ARMS));
    const t = verdict("t-two", () => undefined);
    assert.deepEqual(row(t, "failed runs"), [0, 0, 2, 0]);
    assert.match(t, /^WORSE$/m);
  });
  check("topic: arms of the other comparison, or main's code under topic's name, stop cases.ts", () => {
    assert.match(topicCases(base).text, /unknown arm prod-a/);
    assert.match(cases(both).text, /unknown arm topic-a/);
    assert.match(topicCases(replays("t-code.json", (o, a) => (isTopic(a) ? { ...o, code: MAIN } : o), undefined, TOPIC_ARMS)).text, /ran other thread code/);
  });

  const made2 = sh("node", "--no-warnings", "--import", "./deps.ts", "cases.ts", "calibrate");
  assert.equal(made2.code, 0, made2.text);
  const answer = (wrong: number) => {
    let w = wrong;
    const facts = load("calibrate-facts-cases.yaml").map((c: any) => ({ vars: c.vars, response: { output: { verdicts: c.vars.known.split(" ").map((k: string, i: number) => {
      const miss = k === "unsupported" && w-- > 0;
      return { id: i + 1, evidence: "", supported: k !== "unsupported" || miss, this_story: k !== "other_story", already_known: k === "already_known" };
    }) } } }));
    const links = load("calibrate-links-cases.yaml").map((c: any) => ({ vars: c.vars, response: { output: { evidence: "", threads: c.vars.known.split(" ").filter(Boolean).map(Number) } } }));
    return [file("cf.json", [...facts, ...facts, ...facts]), file("cl.json", [...links, ...links, ...links])];
  };
  check("calibration: a judge that is right is used", () => { const t = tally("calibrate", ...answer(0)); assert.equal(t.code, 0, t.text); assert.match(t.text, /^judge used$/m); });
  check("calibration: one miss of a kind is allowed, two are not", () => { assert.equal(tally("calibrate", ...answer(1)).code, 0); const t = tally("calibrate", ...answer(2)); assert.equal(t.code, 1); assert.match(t.text, /STOP/); });
  check("calibration: half the answers are no verdict", () => assert.match(tally("calibrate", answer(0)[0]!).text, /answers are missing/));
} finally {
  rmSync(dir, { recursive: true, force: true });
}

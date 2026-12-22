// usage: node --import ./deps.ts cases.ts calibrate | smoke REPLAY.json... | judge REPLAY.json... | topic REPLAY.json...
// judge: main against production, writes judge-{facts,links}-cases.yaml and key.jsonl (which arm is which).
// topic: fix/thread-topic against main, writes judge-topic-cases.yaml and key-topic.jsonl. THREADS_OUT: another folder for them.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { parse } from "../../../../digest/node_modules/csv-parse/dist/esm/sync.js";
import { storedArticleCsvs } from "../../../../digest/src/render/model/articles.ts";
import { cited, cleanFact, whatsNew } from "../../../../digest/src/threads/text.ts";
import { articlesText, loadRuns, outputs, plain } from "../repair-coherence/lib.ts";

const HERE = `${import.meta.dirname}/`;
const OUT = process.env["THREADS_OUT"] ?? HERE;
const RUNS = Array.from({ length: 12 }, (_, i) => Number(process.env["THREADS_FIRST_RUN"] ?? 382) + i);
const PRODUCTION = "00e7e9eb";
const TOPIC = process.env["TOPIC_REF"] ?? "fix/thread-topic";
const SHOWN = 3; // site/threads.ts shows the first three facts of a day, and the next day's synthesis is given no others
const ARTICLES = 8;
type Fact = { fact: string; sources: string[] };

const [mode, ...paths] = process.argv.slice(2);
const topic = mode === "topic";
const PAIRS = mode === "smoke" ? ["main", "prod", "topic"] : topic ? ["main", "topic"] : ["main", "prod"];
const ARMS = PAIRS.flatMap((p) => [`${p}-a`, `${p}-b`]);
const save = (name: string, cases: unknown[]) => { writeFileSync(`${OUT}/${name}`, JSON.stringify(cases, null, 1)); console.log(`${name}: ${cases.length} cases`); };
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const byHash = <T>(xs: T[], f: (x: T) => string) => [...xs].sort((a, b) => (hash(f(a)) < hash(f(b)) ? -1 : 1));
const lines = (name: string): any[] => readFileSync(HERE + name, "utf8").split("\n").map((l) => l.replace(/^\x01|\x01$/g, "")).filter(Boolean).map((l) => JSON.parse(l));

const data = lines("data.jsonl");
const updates = Map.groupBy(data.filter((d) => d.kind === "update").sort((a, b) => a.run - b.run), (d) => d.thread as number);
const shownFacts = (whats_new: unknown[]): Fact[] => whats_new.map((f: any) => ({ fact: cleanFact(f), sources: cited(f?.sources) })).filter((f) => f.fact).slice(0, SHOWN);
const before = (thread: number, run: number) => (updates.get(thread) ?? []).filter((u) => u.run < run);
const stored = (thread: number, run: number): Fact[] => shownFacts(whatsNew((updates.get(thread) ?? []).find((u) => u.run === run)?.content));

const corpora = loadRuns();
const rowsOf = new Map<number, Map<string, any>>();
function corpus(run: number): Map<string, any> {
  if (!rowsOf.has(run)) {
    const files = storedArticleCsvs(Object.fromEntries(corpora.get(run)!.files));
    rowsOf.set(run, new Map(files.flatMap(([, text]) => parse(text, { columns: true, skip_empty_lines: true, relax_column_count: true }) as any[]).map((r) => [r.article_id, r])));
  }
  return rowsOf.get(run)!;
}

function factsCase(id: string, run: number, thread: number, today: string, facts: Fact[]) {
  const have = corpus(run);
  const earlier = before(thread, run).map((u, i) => [`Day ${i + 1}: ${u.label}`, ...shownFacts(whatsNew(u.content)).map((f) => `  - ${f.fact}`)].join("\n")).join("\n");
  const ids = [...new Set(facts.flatMap((f) => f.sources))].filter((a) => have.has(a)).sort();
  return { vars: {
    case: id, n: facts.length, earlier: plain(earlier), today: plain(today),
    facts: plain(facts.map((f, i) => `${i + 1}. ${f.fact} (cites ${f.sources.filter((a) => have.has(a)).join(", ") || "no article"})`).join("\n")),
    articles: ids.length ? plain(articlesText(corpora.get(run)!, ids)) : "(none)",
  } };
}
function linksCase(id: string, run: number, candidates: any[], story: { label: string; article_ids: string[] }) {
  const have = corpus(run);
  const threads = candidates.map((c) => {
    const last = before(c.thread_id, run).map((u) => shownFacts(whatsNew(u.content))).filter((f) => f.length).at(-1) ?? [];
    return [`[${c.thread_id}] ${c.recent_labels.join(" -> ")}`, ...last.map((f) => `    ${f.fact}`)].join("\n");
  }).join("\n");
  const arts = story.article_ids.flatMap((a) => have.get(a) ?? []).slice(0, ARTICLES);
  return { vars: {
    case: id, ids: candidates.map((c) => c.thread_id).join(" "), threads: plain(threads), today: plain(story.label), shown: arts.length,
    articles: plain(arts.map((a) => `- ${a.title}: ${a.summary}`).join("\n")),
  } };
}

// The provider's fingerprint of the thread code, computed from the commit an arm should have run.
const CODE = ["agents/thread-link.md", "agents/thread-synthesis.md", "agents/thread-audit.md", "src/activities/threads.ts", "src/threads/link.ts", "src/threads/synthesis.ts", "src/threads/store.ts", "src/threads/text.ts"];
const codeOf = (read: (f: string) => string) => hash(CODE.map(read).join("\0")).slice(0, 12);
const codeAt = (ref: string) => codeOf((f) => execFileSync("git", ["show", `${ref}:digest/${f}`], { cwd: HERE, encoding: "utf8" }));
const expected: Record<string, string> = { main: codeOf((f) => readFileSync(`${HERE}../../../../digest/${f}`, "utf8")), prod: codeAt(PRODUCTION), topic: codeAt(TOPIC) };

function replays() {
  const rows = outputs(paths);
  for (const r of rows) {
    if (!ARMS.includes(r.label)) throw new Error(`unknown arm ${r.label}`);
    if (r.label.startsWith("topic") && expected["topic"] === expected["main"]) throw new Error(`${TOPIC} has main's thread code: its change is not committed`);
    if (r.out && r.out.code !== expected[r.label.split("-")[0]]) throw new Error(`${r.label} run ${r.vars.run} ran other thread code than its commit's (${r.out.code}): the image was built from another checkout`);
  }
  return rows;
}
const unreached = (o: any) => !o || o.failures.some((f: any) => f.unreached);

if (mode === "calibrate") {
  const facts: unknown[] = [], links: unknown[] = [];
  for (const e of lines("calibration.jsonl")) {
    if (RUNS.includes(e.run)) throw new Error(`calibration run ${e.run} is in the test set`);
    if (e.story !== undefined) {
      const trace = JSON.parse(data.find((d) => d.kind === "links" && d.run === e.run).content);
      const c = linksCase(`cl${String(links.length + 1).padStart(3, "0")}`, e.run, trace.candidates, trace.stories[e.story]);
      if (e.threads.some((t: number) => !trace.candidates.some((x: any) => x.thread_id === t))) throw new Error(`run ${e.run}: the known thread was not offered`);
      links.push({ vars: { ...c.vars, known: e.threads.join(" ") } });
      continue;
    }
    const own = stored(e.thread, e.run);
    const items = [
      ...e.clean.map((c: any) => ({ kind: "clean", ...(typeof c === "number" ? own[c] : c) })),
      ...e.planted.map((p: any) => ({ kind: p.kind, ...(p.fact ? { fact: p.fact, sources: p.sources } : stored(p.from ?? e.thread, e.run)[p.index]) })),
    ];
    for (const f of items) if (!f.fact || f.sources.some((a: string) => !corpus(e.run).has(a))) throw new Error(`run ${e.run} thread ${e.thread}: bad entry ${JSON.stringify(f)}`);
    const order = byHash(items, (f) => f.fact);
    const label = updates.get(e.thread)!.find((u) => u.run === e.run).label;
    const c = factsCase(`cf${String(facts.length + 1).padStart(3, "0")}`, e.run, e.thread, label, order);
    facts.push({ vars: { ...c.vars, known: order.map((f) => f.kind).join(" ") } });
  }
  save("calibrate-facts-cases.yaml", facts);
  save("calibrate-links-cases.yaml", links);
} else if (mode === "smoke") {
  for (const r of replays()) {
    console.log(`${r.label} run ${r.vars.run}: ${r.out ? "" : `NO OUTPUT ${String(r.error).slice(0, 300)}`}`);
    if (!r.out) continue;
    const o = r.out;
    console.log(`  thread code as expected; ${o.stories.length} stories, ${o.stories.filter((s: any) => s.thread).length} linked, ${o.threads.length} threads with a synthesis, facts written ${o.threads.reduce((n: number, t: any) => n + t.written, 0)}, shown ${o.threads.reduce((n: number, t: any) => n + shownFacts(t.whats_new).length, 0)}, audits failed open ${o.threads.filter((t: any) => t.audit_failed).length}`);
    console.log(`  ${JSON.stringify(o.usage)}`);
    for (const f of o.failures) console.log(`  FAILED ${f.step}${f.unreached ? " (never reached a model)" : ""}: ${f.error.slice(0, 200)}`);
    if (o.threads[0]) console.log(`  first shown: ${shownFacts(o.threads[0].whats_new)[0]?.fact ?? "(none)"}`);
  }
} else if (mode === "judge" || topic) {
  const cell = new Map<string, any>();
  const pending = new Map<string, number>();
  for (const r of replays()) {
    const k = `${r.label} ${r.vars.run}`;
    if (!RUNS.includes(Number(r.vars.run))) throw new Error(`run ${r.vars.run} is not in the test set`);
    if (!unreached(r.out)) {
      if (cell.has(k)) throw new Error(`${k} has two results: a result is never replaced`);
      cell.set(k, r.out);
    } else pending.set(k, (pending.get(k) ?? 0) + 1);
  }
  // Rule: a call that never reached a model is rerun once; the second time it counts as a failed run.
  for (const [k, n] of pending) if (!cell.has(k) && n >= 2) cell.set(k, { failures: [{ step: "run", error: "no model reached, twice" }] });
  const missing = ARMS.flatMap((a) => RUNS.map((r) => `${a} ${r}`)).filter((k) => !cell.has(k));
  if (missing.length) throw new Error(`no result, replay these (once) and pass that file too: ${missing.join(", ")}`);

  const key: any[] = [], facts: any[] = [], links: any[] = [];
  const failed = (o: any) => o.failures.length > 0;
  const used = RUNS.filter((r) => !ARMS.some((a) => failed(cell.get(`${a} ${r}`))));
  for (const arm of ARMS) for (const run of RUNS) {
    const o = cell.get(`${arm} ${run}`);
    const sum = (f: (t: any) => number) => (o.threads ?? []).reduce((n: number, t: any) => n + f(t), 0);
    key.push({ type: "arm", arm, run, used: used.includes(run), failed: failed(o), why: o.failures.map((f: any) => `${f.step}: ${f.error}`).join("; ").slice(0, 300), linked: (o.stories ?? []).filter((s: any) => s.thread).length, written: sum((t) => t.written), kept: sum((t) => t.whats_new.length), failed_open: sum((t) => Number(t.audit_failed)), usage: o.usage ?? null });
  }
  let agreed = 0, apart = 0;
  for (const run of used) {
    const arms = ARMS.map((arm) => ({ arm, o: cell.get(`${arm} ${run}`) }));
    const same = (what: string, f: (o: any) => unknown) => { if (new Set(arms.map(({ o }) => JSON.stringify(f(o)))).size > 1) throw new Error(`run ${run}: the arms were given different ${what}`); };
    same("stories", (o) => o.stories.map((s: any) => [s.label, s.article_ids]));
    same("active threads", (o) => o.candidates);
    const { stories, candidates } = arms[0]!.o;
    const linked = (i: number) => new Set(arms.map(({ o }) => o.stories[i].thread));
    if (!topic) for (const [i, story] of stories.entries()) {
      if (linked(i).size === 1) { agreed++; continue; }
      const id = `run ${run} story ${i}`;
      links.push({ id, ...linksCase(id, run, candidates, story) });
      for (const { arm, o } of arms) key.push({ type: "link", arm, run, story: i, case: id, linked: o.stories[i].thread, others: o.stories.flatMap((s: any, j: number) => (j !== i && s.thread ? [s.thread] : [])) });
    }
    const days = new Map<string, { thread: number; story: number; by: { arm: string; facts: Fact[] }[] }>();
    for (const { arm, o } of arms) for (const t of o.threads) {
      const k = `${t.thread} ${t.story}`;
      if (!days.has(k)) days.set(k, { thread: t.thread, story: t.story, by: [] });
      days.get(k)!.by.push({ arm, facts: shownFacts(t.whats_new) });
    }
    // main and topic share the linker, so a day they linked differently differs by chance: it is left out of both.
    if (topic) for (const [k, d] of days) if (linked(d.story).size > 1) { days.delete(k); apart++; }
    for (const [k, d] of days) {
      const name = (f: Fact) => JSON.stringify([f.fact, [...f.sources].sort()]);
      const all = byHash([...new Map(d.by.flatMap((b) => b.facts).map((f) => [name(f), f])).values()], name);
      if (!all.length) continue;
      const id = `run ${run} thread ${k}`;
      facts.push({ id, ...factsCase(id, run, d.thread, stories[d.story].label, all) });
      for (const { arm, facts: mine } of d.by) for (const f of mine) key.push({ type: "fact", arm, run, thread: d.thread, case: id, n: all.findIndex((x) => name(x) === name(f)) + 1 });
    }
  }
  // Short ids, in an order that says nothing: promptfoo has redacted long ones.
  for (const [prefix, cases] of [[topic ? "t" : "f", facts], ["l", links]] as const) {
    const short = new Map(byHash(cases, (c: any) => c.id).map((c: any, i) => [c.id, `${prefix}${String(i + 1).padStart(3, "0")}`]));
    for (const c of cases) c.vars.case = short.get(c.id);
    for (const k of key) if (short.has(k.case)) k.case = short.get(k.case);
    cases.sort((a: any, b: any) => (a.vars.case < b.vars.case ? -1 : 1));
  }
  key.unshift({ type: "meta", arms: ARMS, runs: RUNS, used, agreed, ...(topic ? { apart } : {}), facts: facts.map((c) => c.vars.case), links: links.map((c) => c.vars.case) });
  writeFileSync(`${OUT}/${topic ? "key-topic" : "key"}.jsonl`, key.map((k) => `${JSON.stringify(k)}\n`).join(""));
  save(topic ? "judge-topic-cases.yaml" : "judge-facts-cases.yaml", facts.map(({ vars }) => ({ vars })));
  if (!topic) save("judge-links-cases.yaml", links.map(({ vars }) => ({ vars })));
  console.log(`runs used ${used.length} of ${RUNS.length}; ${topic ? `thread days the arms linked differently, left out: ${apart}` : `stories every arm linked alike, not judged: ${agreed}`}`);
  for (const k of key) if (k.type === "arm" && k.failed) console.log(`  FAILED ${k.arm} run ${k.run}: ${k.why}`);
} else throw new Error("usage: cases.ts calibrate | smoke REPLAY.json... | judge REPLAY.json... | topic REPLAY.json...");

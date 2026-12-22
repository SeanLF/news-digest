// The threads phase of one stored run (link, synthesis and audit per thread, finish) on a copy of the clone, through the production
// activities, as workflow/threads.ts runs it. The same file runs in production's checkout, whose replay has no threads mode.
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import pg from "../../../../digest/node_modules/pg/lib/index.js";
import { threadsActivities, threadsConfigFrom } from "../../../../digest/src/activities/threads.ts";
import { agentsWith, type Overrides } from "../../../../digest/src/gate/agent-overrides.ts";
import { ArtifactStore } from "../../../../digest/src/store/artifacts.ts";
import { MODEL_FANOUT_LIMIT, mapBounded } from "../../../../digest/src/workflow/bounded.ts";
import { MODEL_MAX_ATTEMPTS } from "../../../../digest/src/workflow/policy.ts";

const DIGEST = new URL("../../../../digest/", import.meta.url).pathname;
const CODE = ["agents/thread-link.md", "agents/thread-synthesis.md", "agents/thread-audit.md", "src/activities/threads.ts", "src/threads/link.ts", "src/threads/synthesis.ts", "src/threads/store.ts", "src/threads/text.ts"];
const sql = async (url: string, ...qs: string[]) => {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try { for (const q of qs) await c.query(q); } finally { await c.end(); }
};

export default class ThreadsProvider {
  private config: { overrides?: Overrides; retryMs?: number };
  private query: any;
  constructor(o: any, query?: any) { this.config = o.config ?? {}; this.query = typeof query === "function" ? query : undefined; }
  id() { return "threads-phase"; }
  async callApi(_p: string, context: { vars: { run: number } }) {
    const admin = process.env["REPLAY_ADMIN_URL"]!;
    const run = Number(context.vars.run);
    const db = `replay_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
    const dbUrl = Object.assign(new URL(admin), { pathname: `/${db}` }).toString();
    const code = createHash("sha256").update(CODE.map((f) => readFileSync(DIGEST + f, "utf8")).join("\0")).digest("hex").slice(0, 12);
    const agentsDir = agentsWith(`${DIGEST}agents/`, this.config.overrides ?? {});
    const rows: any[] = [];
    const t0 = Date.now();
    const costUsd = () => rows.reduce((n, r) => n + r.costUsd, 0);
    // A step whose every call errored at no cost never reached a model (login, network): no result, rather than a failure.
    const unreached = (mine: any[]) => mine.length > 0 && mine.every((r) => r.outcome === "error" && r.costUsd === 0);
    try {
      await sql(admin, `CREATE DATABASE ${db} TEMPLATE digest_clone`);
      // The run and every later one leave the threads, as in gate/stage-replay.ts: the arm sees what production saw that day.
      await sql(dbUrl, `DELETE FROM thread_question_resolutions WHERE resolved_run_id >= ${run}`, `DELETE FROM thread_questions WHERE raised_run_id >= ${run}`, `DELETE FROM thread_updates WHERE run_id >= ${run}`);
      const store = new ArtifactStore(dbUrl);
      let attempt = 1;
      const acts = threadsActivities({
        store, dbUrl, agentsDir, maxAttempts: MODEL_MAX_ATTEMPTS,
        config: threadsConfigFrom({ THREADS_ENABLED: "true", THREAD_LATEBIND: "true" }),
        onUsage: (r) => { rows.push(r); },
        signal: () => AbortSignal.timeout(15 * 60_000),
        attempt: () => attempt,
        ...(this.query ? { query: this.query } : {}),
      });
      const retried = async <T>(step: (n: number) => Promise<T>): Promise<T> => {
        for (let n = 1; ; n++)
          try { return await step(n); }
          catch (e) {
            if (n >= MODEL_MAX_ATTEMPTS) throw e;
            await new Promise((r) => setTimeout(r, (this.config.retryMs ?? 30_000) * 2 ** (n - 1)));
          }
      };
      const { plans } = await retried((n) => { attempt = n; return acts.threadsLink(run, true); });
      const settled = await mapBounded(plans, MODEL_FANOUT_LIMIT, (p) => retried(() => acts.threadSynthesis(run, p)));
      const report: any = { outcomes: [], failures: [] };
      settled.forEach((s, i) => { if (s.status === "fulfilled") report.outcomes.push(s.value); else report.failures.push({ threadId: plans[i]!.threadId, error: String(s.reason) }); });
      await acts.threadsFinish(run, report);
      const read = async (name: string) => JSON.parse(await store.content(run, name));
      const trace = await read("thread_links.json");
      const assigned = await read("thread_assignments.json");
      const installments = await read("thread_installments.json");
      const threads = await Promise.all(plans.filter((p) => !report.failures.some((f: any) => f.threadId === p.threadId)).map(async (p) => {
        const audit = await read(`thread_audit_t${p.threadId}.json`);
        const { whats_new } = installments.find((i: any) => i.thread_id === p.threadId);
        return { thread: p.threadId, story: assigned.findIndex((a: any) => a.thread_id === p.threadId), whats_new, written: audit.supported.length, audit_failed: audit.audit_failed, off_thread: audit.off_thread ?? 0 };
      }));
      const failures = [
        ...(trace.linker_ok ? [] : [{ step: "link", error: "the linker failed on every attempt: all stories start new threads", unreached: unreached(rows.filter((r) => r.stage === "thread_link")) }]),
        ...report.failures.map((f: any) => ({ step: `thread ${f.threadId}`, error: f.error, unreached: unreached(rows.filter((r) => r.thread === f.threadId)) })),
      ];
      const set = (k: string) => [...new Set(rows.map((r) => String(r[k])))];
      return {
        output: JSON.stringify({
          run, code, failures, threads, candidates: trace.candidates,
          stories: trace.stories.map((s: any, i: number) => ({ label: s.label, article_ids: s.article_ids, proposed: s.proposed_thread, refused: s.refused, thread: assigned[i].is_new ? null : assigned[i].thread_id })),
          usage: { calls: rows.length, notOk: rows.filter((r) => r.outcome !== "ok").length, costUsd: costUsd(), models: set("model"), efforts: set("effort"), ms: Date.now() - t0 },
        }),
        cost: costUsd(), latencyMs: Date.now() - t0,
      };
    } finally {
      rmSync(agentsDir, { recursive: true, force: true });
      await sql(admin, `DROP DATABASE IF EXISTS ${db} WITH (FORCE)`).catch(() => undefined);
    }
  }
}

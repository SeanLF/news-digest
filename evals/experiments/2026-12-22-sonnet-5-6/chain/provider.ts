// WRITE, then for each checker arm COHERENCE, REPAIR and assembly, on one copy of the clone, through the production activities.
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import pg from "../../../../digest/node_modules/pg/lib/index.js";
import { assemble } from "../../../../digest/src/activities/assemble.ts";
import { coherenceActivity, draftFrom } from "../../../../digest/src/activities/coherence.ts";
import { repairActivity } from "../../../../digest/src/activities/repair.ts";
import { writeActivities } from "../../../../digest/src/activities/write.ts";
import { storyStates } from "../../../../digest/src/contracts/story.ts";
import { agentsWith, type Overrides } from "../../../../digest/src/gate/agent-overrides.ts";
import { ArtifactStore } from "../../../../digest/src/store/artifacts.ts";
import { MODEL_FANOUT_LIMIT, mapBounded } from "../../../../digest/src/workflow/bounded.ts";
import { MODEL_MAX_ATTEMPTS } from "../../../../digest/src/workflow/policy.ts";

const AGENTS = new URL("../../../../digest/agents/", import.meta.url).pathname;
const sql = async (url: string, q: string) => {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try { await c.query(q); } finally { await c.end(); }
};
const meter = () => {
  const u = { calls: 0, costUsd: 0, models: [] as string[], efforts: [] as string[] };
  return { u, onUsage: (r: any) => {
    u.calls++; u.costUsd += r.costUsd;
    if (!u.models.includes(r.model)) u.models.push(r.model);
    if (!u.efforts.includes(String(r.effort))) u.efforts.push(String(r.effort));
  } };
};

export default class ChainProvider {
  private config: { write: Overrides; checks: Record<string, Overrides> };
  constructor(o: any) { this.config = o.config; }
  id() { return `chain:${Object.keys(this.config.checks).join("+")}`; }
  async callApi(_p: string, context: { vars: { run: number } }) {
    const admin = process.env["REPLAY_ADMIN_URL"]!;
    const run = Number(context.vars.run);
    const db = `replay_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
    const dirs: string[] = [];
    const agents = (o: Overrides) => { const d = agentsWith(AGENTS, o); dirs.push(d); return d; };
    const signal = () => AbortSignal.timeout(45 * 60_000);
    const t0 = Date.now();
    let total = 0;
    try {
      await sql(admin, `CREATE DATABASE ${db} TEMPLATE digest_clone`);
      const store = new ArtifactStore(Object.assign(new URL(admin), { pathname: `/${db}` }).toString());
      const need = async (n: string) => { const p = await store.find(run, n); if (!p) throw new Error(`run ${run} has no ${n}`); return p; };
      const [selected, clusters, fulltext] = [await need("selected.json"), await need("clusters.json"), await need("article_fulltext.json")];
      const wm = meter();
      const w = writeActivities({ store, agentsDir: agents(this.config.write), onUsage: wm.onUsage, signal });
      const { plans } = await w.planStories(run, selected, clusters);
      let retries = 0;
      const settled = await mapBounded(plans, MODEL_FANOUT_LIMIT, async (p) => {
        for (let i = 1; ; i++)
          try { return await w.writeStory(run, p, selected, undefined, true); }
          catch (e) { if (i >= MODEL_MAX_ATTEMPTS) throw e; retries++; }
      });
      const lost = settled.find((s) => s.status === "rejected");
      const write = { ...wm.u, retries, ms: Date.now() - t0 };
      total += wm.u.costUsd;
      if (lost) return { output: JSON.stringify({ run, write, failure: String((lost as any).reason), arms: {} }), cost: total };
      const drafts = settled.map((s) => (s as any).value);
      const draft = await draftFrom(store, drafts);
      const arms: Record<string, unknown> = {};
      for (const [arm, o] of Object.entries(this.config.checks)) {
        const m = meter();
        const t = Date.now();
        try {
          const deps = { store, agentsDir: agents(o), onUsage: m.onUsage, signal };
          const report = await coherenceActivity(deps)(run, drafts, fulltext, undefined, true);
          const repair = await repairActivity({ ...deps, maxAttempts: MODEL_MAX_ATTEMPTS })(run, drafts, report, true);
          const ms = Date.now() - t;
          const results = JSON.parse(await store.get(report)).results;
          const resolution = JSON.parse(await store.get(repair));
          const out = await assemble(store, run, drafts, report, repair, null);
          const states = storyStates(draft, results, resolution.results);
          const kept = states.filter((s) => s.state !== "dropped");
          const stories = [...out.selections.must_know, ...out.selections.should_know];
          if (stories.length !== kept.length) throw new Error("assembled stories do not line up with their states");
          arms[arm] = {
            stories: stories.map((s, i) => ({ story_id: kept[i]!.story_id, tier: kept[i]!.tier, state: kept[i]!.state, ...s })),
            dropped: states.filter((s) => s.state === "dropped").map((s) => ({ story_id: s.story_id, headline: s.story.headline })),
            report: out.report, results, resolution: resolution.results, usage: { ...m.u, ms },
            ...(resolution.fault ? { failure: resolution.fault } : {}),
          };
        } catch (e) { arms[arm] = { failure: String(e), usage: { ...m.u, ms: Date.now() - t } }; }
        total += m.u.costUsd;
      }
      return { output: JSON.stringify({ run, write, draft, arms }), cost: total, latencyMs: Date.now() - t0 };
    } finally {
      for (const d of dirs) rmSync(d, { recursive: true, force: true });
      await sql(admin, `DROP DATABASE IF EXISTS ${db} WITH (FORCE)`).catch(() => undefined);
    }
  }
}

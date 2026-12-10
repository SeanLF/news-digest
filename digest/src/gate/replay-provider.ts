import { randomUUID } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import pg from "pg";
import { articleFiles } from "../render/model/articles.ts";
import { ArtifactStore } from "../store/artifacts.ts";
import { loadCorpus } from "../store/corpus.ts";
import { agentsWith, overrideLabel, type Overrides } from "./agent-overrides.ts";
import { applyAttributePlants, type AttributePlant as P, type FulltextMap as F } from "./plant.ts";
import { MODES, replay, type Mode } from "./stage-replay.ts";

interface Config {
  mode: Mode;
  overrides?: Overrides;
  template?: string;
  agentsDir?: string;
  plants?: string;
  from?: "prepare" | "cluster";
}
export const OUTPUT: Record<Mode, string> = {
  cluster: "clusters.json",
  select: "selected.json",
  coherence: "coherence_report.json",
  attribute: "attribution.json",
  repair: "repair_resolution.json",
};

async function admin(url: string, sql: string): Promise<void> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query(sql);
  } finally {
    await c.end();
  }
}
export async function applyPlantsToStore(s: ArtifactStore, r: number, p: readonly P[]) {
  const names = await s.names(r);
  const ft = (
    names.includes("article_fulltext.json") ? JSON.parse(await s.content(r, "article_fulltext.json")) : {}
  ) as F;
  const mutated = applyAttributePlants(await loadCorpus(s, r, { fulltext: false }), ft, p);
  if (names.includes("corpus.json")) await s.replace(r, "corpus.json", JSON.stringify(mutated.articles, null, 2));
  else {
    const files = articleFiles(mutated.articles);
    for (const old of names.filter((n) => /^articles_\d+\.csv$/.test(n)))
      if (!files.has(old)) await s.quarantine(r, old);
    for (const [file, csv] of files) await s.replace(r, file, csv);
  }
  if (names.includes("article_fulltext.json") || Object.keys(mutated.fulltext).length)
    await s.replace(r, "article_fulltext.json", JSON.stringify(mutated.fulltext, null, 2));
}
export default class ReplayProvider {
  private readonly config: Required<Pick<Config, "mode" | "template" | "agentsDir">> & {
    overrides: Overrides;
    plants?: string;
    from?: "prepare" | "cluster";
  };
  constructor(options: { config?: Partial<Config> } = {}) {
    const c = options.config ?? {};
    if (!c.mode || !MODES.includes(c.mode))
      throw new Error(`replay provider needs config.mode, one of ${MODES.join(", ")}`);
    if (c.plants && c.mode !== "attribute") throw new Error("replay provider config.plants is only for mode attribute");
    this.config = {
      mode: c.mode,
      overrides: c.overrides ?? {},
      template: c.template ?? "digest_clone",
      agentsDir: c.agentsDir ?? new URL("../../agents/", import.meta.url).pathname,
      ...(c.plants ? { plants: c.plants } : {}),
      ...(c.from ? { from: c.from } : {}),
    };
  }
  id(): string {
    return `replay:${this.config.from ? `${this.config.from}+` : ""}${this.config.mode}${this.config.plants ? "+planted" : ""}${overrideLabel(this.config.overrides)}`;
  }
  async callApi(_prompt: string, context: { vars: { run: number | string } }) {
    const adminUrl = process.env["REPLAY_ADMIN_URL"];
    if (!adminUrl) throw new Error("REPLAY_ADMIN_URL is unset (a superuser URL on the Postgres holding the template)");
    const { mode, overrides, template } = this.config;
    const run = Number(context.vars.run);
    const db = `replay_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
    const url = Object.assign(new URL(adminUrl), { pathname: `/${db}` }).toString();
    const agents = agentsWith(this.config.agentsDir, overrides);
    try {
      await admin(adminUrl, `CREATE DATABASE ${db} TEMPLATE ${template}`);
      const store = new ArtifactStore(url);
      const t0 = Date.now();
      let reference: unknown = null;
      let plants: P[] | undefined = undefined;
      let r: Awaited<ReturnType<typeof replay>>;
      try {
        const refPtr = await store.find(run, OUTPUT[mode]);
        if (!refPtr) throw new Error(`run ${run} has no ${OUTPUT[mode]} to compare against`);
        reference = JSON.parse(await store.get(refPtr));
        plants = this.config.plants ? (JSON.parse(readFileSync(this.config.plants, "utf8")) as P[]) : undefined;
        if (plants) await applyPlantsToStore(store, run, plants);
        const from = this.config.from;
        r = await replay(
          mode,
          store,
          run,
          agents,
          from ? { from: from === "prepare" ? { stage: from, dbUrl: url } : { stage: from } } : {},
        );
      } catch (e) {
        if (mode !== "repair") throw e;
        const skipped = e instanceof Error ? e.message : String(e);
        return {
          output: JSON.stringify({ mode, run, skipped, artifact: null, reference: reference ?? null }),
          cost: 0,
          latencyMs: Date.now() - t0,
          metadata: {
            usage: { calls: 0, costUsd: 0, tokens: {}, models: [], efforts: [], lostBatches: [] },
            skipped,
          },
        };
      }
      return {
        output: JSON.stringify({
          mode,
          run,
          artifact: r.artifact,
          failure: r.failure,
          reference,
          plants,
          ...(r.request ? { request: r.request } : {}),
          ...(r.stories ? { stories: r.stories } : {}),
        }),
        cost: r.usage.costUsd,
        latencyMs: Date.now() - t0,
        metadata: { usage: r.usage },
      };
    } finally {
      rmSync(agents, { recursive: true, force: true });
      await admin(adminUrl, `DROP DATABASE IF EXISTS ${db} WITH (FORCE)`).catch(() => undefined);
    }
  }
}

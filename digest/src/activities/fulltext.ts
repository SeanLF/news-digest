import { scrubUrls } from "../contracts/ids.ts";
import type { ArtifactStore, Pointer } from "../store/artifacts.ts";
import type { FulltextFetch, FulltextPlan, FulltextTask } from "./index.ts";

export const FULLTEXT_OUTPUT = "article_fulltext.json";
export const FULLTEXT_HEALTH = "fulltext_health.json";
export const FULLTEXT_TOPUP_HEALTH = "fulltext_topup_health.json";
const SETTLED = new Set(["completed", "no_candidates"]);

type Fetched = FulltextFetch["results"][string];

function fulltextEntry(fetched: Fetched): Record<string, unknown> {
  if (typeof fetched === "string") return { text: scrubUrls(fetched) };
  const { by, genre, publisher, free } = fetched.meta ?? {};
  return {
    text: scrubUrls(fetched.text),
    ...(by ? { by: scrubUrls(by) } : {}),
    ...(genre ? { genre: scrubUrls(genre) } : {}),
    ...(publisher ? { publisher: scrubUrls(publisher) } : {}),
    ...(typeof free === "boolean" ? { free } : {}),
  };
}

export function candidateIds(
  selected: unknown,
  perStory: number,
  skip: (id: string) => boolean = () => false,
): string[] {
  const seen = new Set<string>();
  const sel = (selected ?? {}) as Record<string, unknown>;
  for (const tier of ["must_know", "should_know"]) {
    const stories = sel[tier];
    if (!Array.isArray(stories)) continue;
    for (const story of stories) {
      const ids = (story as { article_ids?: unknown } | null)?.article_ids;
      if (!Array.isArray(ids)) continue;
      for (const id of ids.filter((x): x is string => typeof x === "string" && !skip(x)).slice(0, perStory))
        seen.add(id);
    }
  }
  return [...seen];
}

export function fulltextActivities(deps: {
  store: ArtifactStore;
  perStory: number;
  enabled: boolean;
  notFetched?: ReadonlySet<string>;
}) {
  const { store } = deps;
  const refused = (index: Record<string, { source_id?: unknown } | undefined>) => (id: string) =>
    deps.notFetched?.has(String(index[id]?.source_id)) ?? false;
  return {
    async planFulltext(runId: number, selected: Pointer, force = false): Promise<FulltextPlan> {
      const existing = await store.find(runId, FULLTEXT_OUTPUT);
      if (existing && !force) {
        const health = await store.find(runId, FULLTEXT_HEALTH);
        const outcome = health ? (JSON.parse(await store.get(health)) as { outcome?: unknown }).outcome : undefined;
        if (!health || SETTLED.has(String(outcome))) return { tasks: [], existing };
        await store.quarantine(runId, FULLTEXT_OUTPUT);
        await store.quarantine(runId, FULLTEXT_HEALTH);
        if (await store.find(runId, FULLTEXT_TOPUP_HEALTH)) await store.quarantine(runId, FULLTEXT_TOPUP_HEALTH);
      }
      if (!deps.enabled) return { tasks: [], skip: "disabled" };
      const indexPtr = await store.find(runId, "article_index.json");
      const index = indexPtr
        ? (JSON.parse(await store.get(indexPtr)) as Record<string, { url?: unknown; source_id?: unknown } | undefined>)
        : {};
      const tasks = candidateIds(JSON.parse(await store.get(selected)), deps.perStory, refused(index)).flatMap(
        (id): FulltextTask[] => {
          const url = index[id]?.url;
          return typeof url === "string" && url ? [[id, url]] : [];
        },
      );
      return tasks.length ? { tasks } : { tasks, skip: "no_candidates" };
    },
    async planFulltextTopup(runId: number, drafts: Pointer[], force = false): Promise<FulltextPlan> {
      const text = await store.find(runId, FULLTEXT_OUTPUT);
      const health = await store.find(runId, FULLTEXT_TOPUP_HEALTH);
      if (health && !force) {
        const outcome = (JSON.parse(await store.get(health)) as { outcome?: unknown }).outcome;
        if (SETTLED.has(String(outcome)) && text) return { tasks: [], existing: text };
        await store.quarantine(runId, FULLTEXT_TOPUP_HEALTH);
      }
      if (!deps.enabled) return { tasks: [], skip: "disabled" };
      const have = text
        ? new Set(Object.keys(JSON.parse(await store.get(text)) as Record<string, unknown>))
        : new Set<string>();
      const indexPtr = await store.find(runId, "article_index.json");
      const index = indexPtr
        ? (JSON.parse(await store.get(indexPtr)) as Record<string, { url?: unknown; source_id?: unknown } | undefined>)
        : {};
      const cited = new Set<string>();
      for (const d of drafts)
        for (const s of (JSON.parse(await store.get(d)) as { story: { sources: { article_id: string }[] } }).story
          .sources)
          cited.add(s.article_id);
      const tasks = [...cited]
        .filter((id) => !have.has(id) && !refused(index)(id))
        .flatMap((id): FulltextTask[] => {
          const url = index[id]?.url;
          return typeof url === "string" && url ? [[id, url]] : [];
        });
      return tasks.length ? { tasks } : { tasks, skip: "no_candidates" };
    },
    async storeFulltextTopup(runId: number, fetched: FulltextFetch, force = false): Promise<Pointer> {
      const current = await store.find(runId, FULLTEXT_OUTPUT);
      const merged = { ...(current ? (JSON.parse(await store.get(current)) as Record<string, unknown>) : {}) };
      for (const [id, body] of Object.entries(fetched.results)) merged[id] = fulltextEntry(body);
      const health = JSON.stringify({
        tasks: fetched.tasks,
        extracted: Object.keys(fetched.results).length,
        outcome: fetched.outcome,
      });
      await (force
        ? store.replace(runId, FULLTEXT_TOPUP_HEALTH, health)
        : store.put(runId, FULLTEXT_TOPUP_HEALTH, health));
      const body = Object.keys(merged).length ? JSON.stringify(merged, null, 2) : "{}";
      return current ? store.replace(runId, FULLTEXT_OUTPUT, body) : store.put(runId, FULLTEXT_OUTPUT, body);
    },
    async storeFulltext(runId: number, fetched: FulltextFetch, force = false): Promise<Pointer> {
      const payload = Object.fromEntries(
        Object.entries(fetched.results).map(([id, body]) => [id, fulltextEntry(body)]),
      );
      const write = (name: string, text: string) =>
        force ? store.replace(runId, name, text) : store.put(runId, name, text);
      await write(
        FULLTEXT_HEALTH,
        JSON.stringify({ tasks: fetched.tasks, extracted: Object.keys(payload).length, outcome: fetched.outcome }),
      );
      return write(FULLTEXT_OUTPUT, Object.keys(payload).length ? JSON.stringify(payload, null, 2) : "{}");
    },
  };
}

import { openDb, registerDb } from "./db.ts";
import { emptyPglite, pgliteDb } from "./pglite.ts";
import { RESET_IDENTITIES } from "./schema.ts";

let generation = 0;
export async function migratedDb(runs: { id: number; runAt: string }[] = []): Promise<string> {
  const pg = await emptyPglite();
  const key = `pglite:${++generation}`;
  const mine = generation;
  registerDb(key, () => {
    if (mine !== generation) throw new Error(`${key} was emptied for a newer test database`);
    return pgliteDb(pg);
  });
  const db = openDb(key);
  for (const r of runs) await db.run("INSERT INTO runs (id, started_at) VALUES ($1, $2)", [r.id, r.runAt]);
  await db.exec(RESET_IDENTITIES);
  return key;
}

export const freshDb = (runIds: number[] = [300]): Promise<string> =>
  migratedDb(runIds.map((id) => ({ id, runAt: "2026-09-18 10:25:40" })));

export function articleIndexFor(csv: string): string {
  const entries = [...csv.matchAll(/^"?(A\d+)"?,([^,\n]*),/gm)].map(
    ([, id, sourceId]) => [id!, { url: `https://example.org/${id}`, source_id: sourceId! }] as const,
  );
  return JSON.stringify(Object.fromEntries(entries));
}

export function corpusJsonFor(
  entries: Record<string, { url: string; source_id?: string; title?: string; summary?: string; published?: string }>,
): string {
  return JSON.stringify(
    Object.entries(entries).map(([id, e]) => ({
      id,
      sourceId: e.source_id ?? "src",
      ninjs: {
        uri: e.url,
        altIds: [{ role: "digest-article-id", value: id }],
        headlines: [{ role: "main", value: e.title ?? `Title ${id}` }],
        ...(e.summary ? { descriptions: [{ role: "summary", value: e.summary }] } : {}),
        ...(e.published ? { firstCreated: e.published } : {}),
      },
    })),
  );
}

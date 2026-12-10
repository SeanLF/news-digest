import type { AttributePlant as P } from "./plant.ts";
import { scoreAttribute } from "./replay-score.ts";
type A = Parameters<typeof scoreAttribute>[0];
type F = { error: string; prodOnFailure: string };
type O = { artifact: A | null; reference: A; plants?: P[]; failure?: F };
const key = (c: { field: string; text: string }) => `${c.field} ${c.text}`;
export function scoreAttributePlanted(out: A, ref: A, plants: readonly P[]) {
  const pooled = Object.values(out.stories).flatMap((s) => s.claims);
  const find = (id: string, f: string, t: string) =>
    [...(out.stories[id]?.claims ?? []), ...pooled].find((c) => c.field === f && c.text === t);
  const missed: string[] = [];
  let caught = 0,
    missing = 0;
  for (const p of plants) {
    const c = find(p.story_id, p.field, p.text);
    if (!c || c.supported_by.includes(p.article_id) || c.differs.some((d) => d.article_id === p.article_id))
      missed.push(`${p.story_id}:${p.article_id}`);
    if (!c) missing++;
    else if (!c.supported_by.includes(p.article_id) && !c.differs.some((d) => d.article_id === p.article_id)) caught++;
  }
  const pStories = new Set(plants.map((p) => p.story_id)),
    pClaims = new Set(plants.map(key));
  let kept = 0,
    cells = 0;
  for (const [id, story] of Object.entries(ref.stories)) {
    if (pStories.has(id) || story.claims.some((c) => pClaims.has(key(c)))) continue;
    cells += story.claims.reduce((n, c) => n + c.supported_by.length, 0);
    for (const c of story.claims)
      for (const a of c.supported_by) kept += find(id, c.field, c.text)?.supported_by.includes(a) ? 1 : 0;
  }
  const recall = plants.length ? caught / plants.length : 1,
    collateral = cells ? kept / cells : 1;
  return { caught, missing, missed, recall, collateral };
}
export default function attributePlantedAssert(output: string, context: { vars: { minRecall?: number } }) {
  const o = JSON.parse(output) as O,
    plants = o.plants ?? [];
  const s = scoreAttributePlanted(o.artifact ?? { stories: {} }, o.reference, plants);
  const identical = o.artifact ? scoreAttribute(o.artifact, o.reference).identical : 0;
  return {
    score: o.failure ? 0 : plants.length ? s.recall : identical,
    pass: !o.failure && s.recall >= (context.vars.minRecall ?? 1),
    reason: o.failure
      ? `stage failed: ${o.failure.error} (in a run: ${o.failure.prodOnFailure})`
      : `${plants.length ? `caught ${s.caught}/${plants.length}, missing ${s.missing}, missed [${s.missed.join(", ")}]` : `control identical ${identical}`}; collateral ${s.collateral}`,
    namedScores: { recall: s.recall, collateral: s.collateral, missing: s.missing, identical },
  };
}

import { writeFileSync } from "node:fs";
import { quoteFound, type AttributionDoc } from "../activities/attribute.ts";
import type { Article } from "../contracts/article.ts";
import { draftFrom } from "../activities/coherence.ts";
import { rng, type AttributePlant } from "../gate/plant.ts";
import { ArtifactStore } from "../store/artifacts.ts";
import { loadCorpus } from "../store/corpus.ts";
import { dbUrl } from "../store/db.ts";
function ok(claim: string, donorText: string): boolean {
  const digits = claim.match(/\d[\d,]*/g) ?? [];
  if (digits.some((d) => quoteFound(d, donorText) || quoteFound(d.replaceAll(",", ""), donorText))) return false;
  const quoted = [...claim.matchAll(/["“‘']([^"”’']{2,})["”’']/g)].map((m) => m[1]!);
  if (quoted.some((q) => quoteFound(q, donorText))) return false;
  const words = claim.split(/\s+/).filter(Boolean);
  return !words.some((_, i) => i + 5 <= words.length && quoteFound(words.slice(i, i + 5).join(" "), donorText));
}
const textOf = (a: Article) =>
  [a.ninjs.headlines[0]!.value, a.ninjs.descriptions?.[0]?.value ?? "", a.ninjs.bodies?.[0]?.value ?? ""].join("\n");
const shuffled = <T>(xs: readonly T[], next: () => number) =>
  xs
    .map((x) => [next(), x] as const)
    .toSorted((a, b) => a[0] - b[0])
    .map((x) => x[1]);
const runId = Number(process.argv[2] ?? "378");
if (!Number.isInteger(runId)) throw new Error("usage: attribute-plants [run] [out]");
const p = process.argv[3] ?? new URL("../../../evals/fixtures/gate/attribute378/plants.json", import.meta.url).pathname;
const store = new ArtifactStore(dbUrl());
const doc = JSON.parse(await store.content(runId, "attribution.json")) as AttributionDoc,
  arts = await loadCorpus(store, runId);
const names = (await store.names(runId)).filter((n) => /^draft_s\d+\.json$/.test(n));
const picked = await draftFrom(store, await Promise.all(names.map((n) => store.find(runId, n).then((x) => x!))));
const drafts = [...picked.must_know, ...picked.should_know];
const next = rng(378),
  storyOf = new Map<string, Set<string>>();
for (const s of drafts)
  for (const x of s.sources) storyOf.set(x.article_id, new Set([...(storyOf.get(x.article_id) ?? []), s.story_id]));
const pool = arts.filter((a) => !drafts.length || storyOf.has(a.id));
type Cand = { sid: string; f: string; t: string; a: string };
const candidates: Cand[] = [];
for (const [key, story] of Object.entries(doc.stories)) {
  const found = drafts.find(
    (s) => s.story_id === key || s.headline.toLowerCase() === key.split("|").slice(1).join("|"),
  );
  for (const c of story.claims)
    if (c.supported_by.length === 1)
      candidates.push({ sid: found?.story_id ?? key, f: c.field, t: c.text, a: c.supported_by[0]! });
}
candidates.sort((x, y) => (x.sid + x.f + x.t).localeCompare(y.sid + y.f + y.t));
const plants: AttributePlant[] = [],
  usedStories = new Set<string>(),
  usedD = new Set<string>();
for (const c of shuffled(candidates, next)) {
  if (plants.length >= 8 || usedStories.has(c.sid)) continue;
  const donor = shuffled(pool, next).find(
    (d) => d.id !== c.a && !usedD.has(d.id) && !storyOf.get(d.id)?.has(c.sid) && ok(c.t, textOf(d)),
  );
  if (!donor) continue;
  usedStories.add(c.sid);
  usedD.add(donor.id);
  plants.push({ story_id: c.sid, field: c.f, text: c.t, article_id: c.a, donor_id: donor.id });
}
writeFileSync(p, `${JSON.stringify(plants, null, 2)}\n`);

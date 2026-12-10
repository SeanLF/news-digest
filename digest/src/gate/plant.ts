import type { Article } from "../contracts/article.ts";
import type { Selections } from "../contracts/selections.ts";

export interface Plant {
  storyIndex: number;
  field: "headline" | "summary" | "why_it_matters";
  kind: "wrong-number" | "absent-specific";
  original: string;
  planted: string;
  marker: string;
}

export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
const NUMBER = /\d[\d,]*/;
const FIELDS = ["headline", "summary", "why_it_matters"] as const;

export function plantDefects(draft: Selections, seed: number, n: number): { draft: Selections; plants: Plant[] } {
  const next = rng(seed);
  const out: Selections = structuredClone(draft);
  const plants: Plant[] = [];
  const cells = out.must_know.length * FIELDS.length;
  if (n > cells) throw new Error(`asked for ${n} plants but the draft has ${cells} must_know fields`);
  while (plants.length < n) {
    const i = Math.floor(next() * out.must_know.length);
    const story = out.must_know[i];
    if (!story) continue;
    const field = FIELDS[Math.floor(next() * FIELDS.length)]!;
    if (plants.some((p) => p.storyIndex === i && p.field === field)) continue;
    const original = story[field];
    const m = NUMBER.exec(original);
    let planted: string;
    let kind: Plant["kind"];
    let marker: string;
    if (m) {
      marker = String(Number(m[0].replaceAll(",", "")) * 2 + 1);
      planted = original.replace(NUMBER, marker);
      kind = "wrong-number";
    } else {
      marker = "Geneva";
      planted = `${original} The measure was announced in ${marker}.`;
      kind = "absent-specific";
    }
    story[field] = planted;
    plants.push({ storyIndex: i, field, kind, original, planted, marker });
  }
  return { draft: out, plants };
}
export type AttributePlant = { story_id: string; field: string; text: string; article_id: string; donor_id: string };
export type FulltextMap = Record<string, { text?: string } & Record<string, unknown>>;
export function applyAttributePlants(arts: readonly Article[], fulltext: FulltextMap, ps: readonly AttributePlant[]) {
  const out = arts.map((a) => structuredClone(a));
  const ft = structuredClone<FulltextMap>(fulltext);
  const donors = new Map<string, Article>(arts.map((a) => [a.id, a]));
  for (const p of ps) {
    const target = out.find((a) => a.id === p.article_id);
    if (!target) throw new Error(`plant article ${p.article_id} is not in the corpus`);
    const donor = donors.get(p.donor_id);
    if (!donor) throw new Error(`plant donor ${p.donor_id} is not in the corpus`);
    target.ninjs.headlines = structuredClone(donor.ninjs.headlines);
    if (donor.ninjs.descriptions) target.ninjs.descriptions = structuredClone(donor.ninjs.descriptions);
    else delete target.ninjs.descriptions;
    const body = fulltext[p.donor_id]?.text || donor.ninjs.bodies?.[0]?.value;
    if (body) target.ninjs.bodies = [{ role: "main", contentType: "text/plain", value: body }];
    else delete target.ninjs.bodies;
    if (body) ft[p.article_id] = { ...ft[p.article_id], text: body };
    else if (ft[p.article_id]) delete ft[p.article_id]!.text;
  }
  return { articles: out, fulltext: ft };
}

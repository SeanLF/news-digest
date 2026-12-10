import { cosine, tfidf } from "../../../digest/src/cluster/tfidf.ts";

export interface Headline {
  line: number;
  date: string;
  tier: string;
  text: string;
}

export interface Tags {
  entities: string[];
  keywords: string[];
  primary_event: string;
}

export interface Story {
  key: string;
  headline: string;
  summary: string;
  tags: Tags;
}

export interface RunData {
  run: number;
  headlines: Headline[];
  stories: Story[];
}

export type FilterName =
  | "E"
  | "T0.1"
  | "T0.2"
  | "T0.3"
  | "E+Y"
  | "T0.1+Y"
  | "T0.2+Y"
  | "T0.3+Y";

export const FILTERS: FilterName[] = ["E", "T0.1", "T0.2", "T0.3", "E+Y", "T0.1+Y", "T0.2+Y", "T0.3+Y"];

export function yesterdayDate(run: RunData): string | undefined {
  let latest: string | undefined;
  for (const h of run.headlines) if (latest === undefined || h.date > latest) latest = h.date;
  return latest;
}

function entityInHeadline(text: string, entities: string[]): boolean {
  for (const raw of entities) {
    const entity = raw.trim();
    if (!entity) continue;
    const escaped = entity.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, "iu");
    if (re.test(text)) return true;
  }
  return false;
}

export function storyTextForTfidf(story: Story): string {
  return [story.headline, story.tags.primary_event, ...story.tags.keywords].filter(Boolean).join(" ");
}

const cosineCache = new WeakMap<RunData, Map<string, number[]>>();

export function tfidfCosines(run: RunData, story: Story): number[] {
  const storyText = storyTextForTfidf(story);
  let byText = cosineCache.get(run);
  if (!byText) {
    byText = new Map();
    cosineCache.set(run, byText);
  }
  const cached = byText.get(storyText);
  if (cached) return cached;
  const docs = [...run.headlines.map((h) => h.text), storyText];
  const vecs = tfidf(docs);
  const storyVec = vecs[vecs.length - 1]!;
  const cos = run.headlines.map((_, i) => cosine(vecs[i]!, storyVec));
  byText.set(storyText, cos);
  return cos;
}

export function keptLines(run: RunData, story: Story, filter: FilterName): Set<number> {
  const plusY = filter.endsWith("+Y");
  const base = plusY ? filter.slice(0, -2) : filter;
  const threshold = base === "E" ? undefined : Number.parseFloat(base.slice(1));
  const cosines = threshold === undefined ? undefined : tfidfCosines(run, story);
  const yesterday = plusY ? yesterdayDate(run) : undefined;
  const kept = new Set<number>();
  run.headlines.forEach((h, i) => {
    let keep = threshold === undefined ? entityInHeadline(h.text, story.tags.entities) : cosines![i]! >= threshold;
    if (plusY && yesterday !== undefined && h.date === yesterday) keep = true;
    if (keep) kept.add(h.line);
  });
  return kept;
}

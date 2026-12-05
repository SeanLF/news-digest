import { sameStory, withStoryIds } from "./story-match.ts";

type Field = "headline" | "summary" | "why_it_matters";
export interface PlantedKey {
  hard_positives: { idx: number; field: Field }[];
  clean_fields: { idx: number; field: Field }[];
  found_defects?: { idx: number; field: Field }[];
}
interface Report {
  results: {
    story_id?: string;
    article_ids: string[];
    headline: string;
    pass: boolean;
    failed_fields?: Field[] | undefined;
  }[];
}
interface DraftStory {
  story_id?: string;
  headline: string;
  sources: { article_id: string }[];
}

export function flaggedFields(
  report: Report,
  draft: { must_know: DraftStory[]; should_know?: DraftStory[] },
): Set<string>[] {
  const tagged = withStoryIds(draft);
  return [...tagged.must_know, ...(tagged.should_know ?? [])].map((s) => {
    const hits = report.results.filter((r) => !r.pass && sameStory(r, s));
    return new Set(hits.flatMap((h) => h.failed_fields ?? []));
  });
}

export function scorePlanted(
  report: Report,
  draft: { must_know: DraftStory[]; should_know?: DraftStory[] },
  key: PlantedKey,
) {
  const flagged = flaggedFields(report, draft);
  const hit = (c: { idx: number; field: Field }) => flagged[c.idx]?.has(c.field) ?? false;
  const missed = key.hard_positives.filter((c) => !hit(c));
  const falseDrops = key.clean_fields.filter(hit);
  return {
    recall: key.hard_positives.length - missed.length,
    planted: key.hard_positives.length,
    falseDrops: falseDrops.length,
    clean: key.clean_fields.length,
    missed: missed.map((c) => `${c.idx}:${c.field}`),
    dropped: falseDrops.map((c) => `${c.idx}:${c.field}`),
    found: (key.found_defects ?? []).filter(hit).length,
    foundOf: (key.found_defects ?? []).length,
  };
}

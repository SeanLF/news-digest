export function normHeadline(headline: string): string {
  let t = (headline ?? "").normalize("NFKC");
  for (const [f, p] of [
    ["’", "'"],
    ["‘", "'"],
    ["“", '"'],
    ["”", '"'],
    ["—", "-"],
    ["–", "-"],
  ] as const)
    t = t.replaceAll(f, p);
  return t
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.,;:!?]+$/, "")
    .toLowerCase()
    .replaceAll("ß", "ss")
    .replaceAll("ς", "σ");
}

export const itemIds = (sources: { article_id: string }[]): Set<string> => new Set(sources.map((s) => s.article_id));

export function resultMatches(
  result: { article_ids?: string[]; headline?: string },
  ids: Set<string>,
  norm: string,
): boolean {
  const rids = result.article_ids ?? [];
  const rset = new Set(rids);
  if (rset.size && ids.size && rset.size === ids.size && [...rset].every((r) => ids.has(r))) return true;
  return result.headline !== undefined && normHeadline(result.headline) === norm;
}

type Story = { story_id?: string; headline: string; sources: { article_id: string }[] };
export function sameStory(result: { story_id?: string; article_ids?: string[]; headline?: string }, story: Story) {
  if (result.story_id !== undefined && story.story_id !== undefined) return result.story_id === story.story_id;
  return resultMatches(result, itemIds(story.sources), normHeadline(story.headline));
}

export function withStoryIds<T extends { must_know: object[]; should_know?: object[] }>(draft: T): T {
  let n = 0;
  const tag = (s: object) => ({ story_id: `S${++n}`, ...s });
  return {
    ...draft,
    must_know: draft.must_know.map(tag),
    ...(draft.should_know ? { should_know: draft.should_know.map(tag) } : {}),
  };
}

type Stored = { results: Record<string, unknown>[] };
const articleSet = (ids: unknown): string =>
  Array.isArray(ids) ? [...new Set(ids.map(String))].toSorted().join(",") : "";

export function tagStoredOutputs(
  stories: (Story & { story_id: string })[],
  report: Stored,
  resolution: Stored,
): { report: Stored; resolution: Stored } {
  const byResult = (r: Record<string, unknown>) =>
    r["story_id"] !== undefined
      ? [r]
      : stories
          .filter((s) => sameStory(r, s))
          .slice(0, 1)
          .map((s) => ({ story_id: s.story_id, ...r }));
  const byArticles = (r: Record<string, unknown>) =>
    r["story_id"] !== undefined
      ? [r]
      : stories
          .filter((s) => articleSet(s.sources.map((x) => x.article_id)) === articleSet(r["article_ids"]))
          .slice(0, 1)
          .map((s) => ({ story_id: s.story_id, ...r }));
  return {
    report: { ...report, results: report.results.flatMap(byResult) },
    resolution: { ...resolution, results: resolution.results.flatMap(byArticles) },
  };
}

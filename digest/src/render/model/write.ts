import { stringify } from "csv-stringify/sync";
import type { Article } from "../../contracts/article.ts";
import { assertNoUrls, scrubUrls } from "../../contracts/ids.ts";
import type { StoryPlan } from "../../contracts/plan.ts";
import type { Selected } from "../../contracts/selected.ts";

export const WRITE_SHARED = ["recap.txt", "weekly_recap.txt", "recent_digest_headlines.txt"];
export type BudgetLine = { index: number; tier: string; cluster?: number; story: string };

export function oneStorySelected(selected: Selected, plan: StoryPlan): Record<string, unknown> {
  const pick = {
    article_ids: plan.storyIds,
    ...(plan.clusterIndex !== undefined ? { cluster_index: plan.clusterIndex } : {}),
  };
  return {
    must_know: plan.tier === "must_know" ? [pick] : [],
    should_know: plan.tier === "should_know" ? [pick] : [],
    ...(selected.not_covered_blurb ? { not_covered_blurb: selected.not_covered_blurb } : {}),
  };
}

export function budgetText(lines: readonly BudgetLine[], plan: StoryPlan): string | undefined {
  const others = lines.filter(
    (b) =>
      b.index !== plan.index &&
      b.story &&
      !/^cluster \d+$/.test(b.story) &&
      (b.cluster === undefined || b.cluster !== plan.clusterIndex),
  );
  return others.length ? others.map((b) => `${b.tier} | ${b.story}\n`).join("") : undefined;
}

export function modelFulltext(
  fulltext: Record<string, unknown>,
  keep: (id: string) => boolean,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(fulltext)
      .filter(([k]) => keep(k))
      .map(([k, entry]) => [
        k,
        entry !== null && typeof entry === "object" && "text" in entry ? { text: entry.text } : entry,
      ]),
  );
}

export function corpusFulltext(corpus: readonly Article[]): Record<string, { text: string }> {
  return Object.fromEntries(
    corpus.flatMap((a) => (a.ninjs.bodies?.[0] ? [[a.id, { text: a.ninjs.bodies[0].value }] as const] : [])),
  );
}

export function writeFiles(input: {
  selected: Selected;
  plan: StoryPlan;
  header: string[];
  rows: Record<string, string>[];
  fulltext?: Record<string, unknown>;
  shared: ReadonlyMap<string, string>;
  budget?: readonly BudgetLine[];
}): [string, string][] {
  const { plan } = input;
  const keep = new Set(plan.contextIds);
  const raw: [string, string][] = [
    ["selected.json", JSON.stringify(oneStorySelected(input.selected, plan), null, 2)],
    [
      "articles_1.csv",
      stringify(
        input.rows.filter((r) => keep.has(r["article_id"] ?? "")),
        { header: true, columns: input.header },
      ),
    ],
  ];
  if (input.fulltext)
    raw.push([
      "article_fulltext.json",
      JSON.stringify(
        modelFulltext(input.fulltext, (k) => keep.has(k)),
        null,
        2,
      ),
    ]);
  for (const f of WRITE_SHARED) {
    const text = input.shared.get(f);
    if (text !== undefined) raw.push([f, text]);
  }
  const budget = input.budget ? budgetText(input.budget, plan) : undefined;
  if (budget !== undefined) raw.push(["issue_budget.txt", budget]);
  return raw.map(([name, text]) => {
    const clean = scrubUrls(text);
    assertNoUrls(clean);
    return [name, clean];
  });
}

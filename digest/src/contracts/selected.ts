import { z } from "zod";

const Pick = z.object({ cluster_index: z.number().int(), article_ids: z.array(z.string()) });
export const SelectedSchema = z.object({
  must_know: z.array(Pick),
  should_know: z.array(Pick),
  not_covered_blurb: z.string().optional(),
});
export type Selected = z.infer<typeof SelectedSchema>;
export const selectedJsonSchema = (): Record<string, unknown> => z.toJSONSchema(SelectedSchema, { target: "draft-07" });

export const SELECT_CAPS = { must_know: 6, should_know: 14 } as const;

export function checkSelected(s: Selected, knownIds: ReadonlySet<string>): string[] {
  const problems: string[] = [];
  for (const tier of ["must_know", "should_know"] as const)
    s[tier].forEach((p, i) => {
      if (p.article_ids.length === 0) problems.push(`${tier}[${i}] cites no articles`);
      const unknown = p.article_ids.filter((a) => !knownIds.has(a));
      if (unknown.length) problems.push(`${tier}[${i}] cites unknown ids ${unknown.slice(0, 5).join(",")}`);
    });
  for (const tier of ["must_know", "should_know"] as const)
    if (s[tier].length > SELECT_CAPS[tier])
      problems.push(`${tier} has ${s[tier].length} picks; the cap is ${SELECT_CAPS[tier]}`);
  if (s.must_know.length + s.should_know.length === 0) problems.push("selected nothing");
  return problems;
}

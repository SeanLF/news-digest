import { z } from "zod";

const Pick = z.object({ cluster_index: z.number().int(), article_ids: z.array(z.string()) });
export const SelectedSchema = z.object({
  must_know: z.array(Pick),
  should_know: z.array(Pick),
  not_covered_blurb: z.string().optional(),
});
export type Selected = z.infer<typeof SelectedSchema>;
export const selectedJsonSchema = (): Record<string, unknown> => z.toJSONSchema(SelectedSchema, { target: "draft-07" });

const ModelPick = z.object({ cluster_id: z.string(), article_ids: z.array(z.string()) });
export const ModelSelectedSchema = z.object({
  must_know: z.array(ModelPick),
  should_know: z.array(ModelPick),
  not_covered_blurb: z.string().optional(),
});
export type ModelSelected = z.infer<typeof ModelSelectedSchema>;
export const modelSelectedJsonSchema = (): Record<string, unknown> =>
  z.toJSONSchema(ModelSelectedSchema, { target: "draft-07" });

export const SelectClustersSchema = z.object({ clusters: z.array(z.object({ article_ids: z.array(z.string()) })) });

export function resolveModelSelected(
  m: ModelSelected,
  clusters: readonly { article_ids: readonly string[] }[],
): Selected {
  const indexOf = new Map<string, number>(clusters.map((_, i) => [`C${i + 1}`, i] as const));
  const resolve = (p: ModelSelected["must_know"][number]) => {
    const clusterIndex = indexOf.get(p.cluster_id);
    if (clusterIndex === undefined) throw new Error(`unknown cluster_id ${p.cluster_id}`);
    return { cluster_index: clusterIndex, article_ids: p.article_ids };
  };
  return {
    must_know: m.must_know.map(resolve),
    should_know: m.should_know.map(resolve),
    ...(m.not_covered_blurb !== undefined ? { not_covered_blurb: m.not_covered_blurb } : {}),
  };
}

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

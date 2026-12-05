import { z } from "zod";

const Pick = z.object({ cluster_index: z.number().int(), article_ids: z.array(z.string()) });
export const SelectedSchema = z.object({
  must_know: z.array(Pick),
  should_know: z.array(Pick),
  not_covered_blurb: z.string().optional(),
});
export type Selected = z.infer<typeof SelectedSchema>;
export const selectedJsonSchema = (): Record<string, unknown> => z.toJSONSchema(SelectedSchema, { target: "draft-07" });

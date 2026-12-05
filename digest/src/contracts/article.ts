import { z } from "zod";
import { parseArticleId } from "./ids.ts";

export const TRUNCATED = " [truncated]";

const Entry = <R extends string>(role: R) => z.strictObject({ role: z.literal(role), value: z.string() });

export const NinjsSchema = z.strictObject({
  uri: z.string(),
  altIds: z.array(Entry("digest-article-id")).length(1),
  headlines: z.array(Entry("main")).length(1),
  descriptions: z.array(Entry("summary")).optional(),
  bodies: z
    .array(z.strictObject({ role: z.literal("main"), contentType: z.literal("text/plain"), value: z.string() }))
    .optional(),
  firstCreated: z.string().optional(),
  by: z.string().optional(),
  genres: z.array(z.strictObject({ name: z.string() })).optional(),
  infoSources: z.array(z.strictObject({ name: z.string(), role: z.literal("publisher") })).optional(),
});
export type Ninjs = z.infer<typeof NinjsSchema>;

export const ArticleSchema = z.strictObject({
  id: z.string().transform((s, ctx) => {
    try {
      return parseArticleId(s);
    } catch {
      ctx.addIssue({ code: "custom", message: "not an article id" });
      return z.NEVER;
    }
  }),
  sourceId: z.string(),
  ninjs: NinjsSchema,
  accessibleForFree: z.boolean().optional(),
  truncated: z.strictObject({ summary: z.literal(true) }).optional(),
});
export type Article = z.infer<typeof ArticleSchema>;

export const ARTICLE_HEADER = ["article_id", "source_id", "title", "published", "summary"] as const;

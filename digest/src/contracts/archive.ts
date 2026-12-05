import { oc } from "@orpc/contract";
import { mcp } from "@orpc/mcp";
import { z } from "zod";
import { isValidDate } from "./date.ts";

const date = z.string().refine(isValidDate, "a date of the form YYYY-MM-DD");

const readOnly = (title: string, description: string) =>
  oc.meta(mcp.tool({ title, description, annotations: { readOnlyHint: true, openWorldHint: false } }));

export const archiveContract = {
  list_issues: readOnly(
    "List issues",
    "Lists the archive, newest first: date, issue number and the one-line preheader of each issue.",
  )
    .input(
      z.object({
        before: date.optional().describe("Only issues dated before this day (YYYY-MM-DD)"),
        limit: z.number().int().min(1).max(30).default(10).describe("How many issues, 1 to 30"),
      }),
    )
    .output(
      z.object({
        issues: z.array(z.object({ date: z.string(), issueNo: z.number().int(), preheader: z.string() })),
      }),
    ),

  get_issue: readOnly(
    "Get an issue",
    "Returns one issue as Markdown, the same text the site serves at /issues/<date>.md.",
  )
    .input(
      z.object({
        date: z
          .union([z.literal("latest"), date])
          .describe('The issue\'s date (YYYY-MM-DD), or "latest" for the newest issue'),
      }),
    )
    .output(z.object({ date: z.string(), markdown: z.string() }))
    .errors({ NOT_FOUND: {} }),

  search: readOnly(
    "Search stories",
    "Full-text search over story headlines in every issue; returns the date and headline of each hit.",
  )
    .input(
      z.object({
        query: z.string().trim().min(1).max(200).describe("Words to look for"),
        limit: z.number().int().min(1).max(20).default(10).describe("How many hits, 1 to 20"),
      }),
    )
    .output(z.object({ hits: z.array(z.object({ date: z.string().nullable(), headline: z.string() })) })),

  list_threads: readOnly(
    "List threads",
    "Lists the stories the digest follows over time, ongoing first: id, label, status and last update.",
  )
    .input(z.object({ limit: z.number().int().min(1).max(30).default(10).describe("How many threads, 1 to 30") }))
    .output(
      z.object({
        threads: z.array(
          z.object({ id: z.number().int(), label: z.string(), status: z.string(), updatedAt: z.string() }),
        ),
      }),
    ),

  get_thread: readOnly("Get a thread", "Returns one thread: its label, status, dated installments and open questions.")
    .input(z.object({ id: z.number().int().positive().describe("The thread id from list_threads") }))
    .output(
      z.object({
        id: z.number().int(),
        label: z.string(),
        status: z.string(),
        mergedInto: z.number().int().nullable(),
        installments: z.array(
          z.object({
            day: z.string(),
            headline: z.string(),
            issueDate: z.string().nullable(),
            facts: z.array(z.string()),
          }),
        ),
        openQuestions: z.array(z.string()),
      }),
    )
    .errors({ NOT_FOUND: {} }),
};

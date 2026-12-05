import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { stripArticleIds } from "../contracts/leaks.ts";
import { log } from "../log.ts";
import type { SiteConfig } from "./config.ts";
import type { SiteData } from "./data.ts";
import { issueMarkdown } from "./markdown.ts";
import { isValidDate } from "./text.ts";
import { threadDetail, threadIndex } from "./threads.ts";

const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const;

const date = z.string().refine(isValidDate, "a date of the form YYYY-MM-DD");

const ok = (text: string): CallToolResult => ({ content: [{ type: "text", text }] });
const failed = (text: string): CallToolResult => ({ content: [{ type: "text", text }], isError: true });
const clean = (s: string): string => stripArticleIds(s).replace(/\s+/g, " ").trim();

function guarded<A>(tool: string, run: (args: A) => Promise<CallToolResult>): (args: A) => Promise<CallToolResult> {
  return async (args) => {
    try {
      return await run(args);
    } catch (e) {
      log.error({ site: "mcp", tool, error: String(e) });
      return failed("The archive is unavailable; try again shortly.");
    }
  };
}

export function mcpServer(data: SiteData, cfg: Pick<SiteConfig, "digestName">): McpServer {
  const server = new McpServer({ name: cfg.digestName, version: "1.0.0" });

  server.registerTool(
    "list_issues",
    {
      title: "List issues",
      description: "Lists the archive, newest first: date, issue number and the one-line preheader of each issue.",
      inputSchema: {
        before: date.optional().describe("Only issues dated before this day (YYYY-MM-DD)"),
        limit: z.number().int().min(1).max(30).default(10).describe("How many issues, 1 to 30"),
      },
      annotations: READ_ONLY,
    },
    guarded("list_issues", async ({ before, limit }) => {
      const rows = await data.archive({ before, limit });
      if (rows.length === 0) return ok("No issues.");
      return ok(rows.map((r) => `${r.date} (issue ${r.issueNo}): ${clean(r.preheader)}`).join("\n"));
    }),
  );

  server.registerTool(
    "get_issue",
    {
      title: "Get an issue",
      description: "Returns one issue as Markdown, the same text the site serves at /issues/<date>.md.",
      inputSchema: {
        date: z
          .union([z.literal("latest"), date])
          .describe('The issue\'s date (YYYY-MM-DD), or "latest" for the newest issue'),
      },
      annotations: READ_ONLY,
    },
    guarded("get_issue", async (args) => {
      const day = args.date === "latest" ? await data.latestIssueDate() : args.date;
      if (!day) return failed("There are no issues yet.");
      const issue = await data.issue(day);
      if (!issue) return failed(`There is no issue dated ${day}.`);
      if (issue.markdown === null) return failed(`The issue dated ${day} has no Markdown version.`);
      return ok(issueMarkdown(cfg.digestName, day, issue.markdown));
    }),
  );

  server.registerTool(
    "search",
    {
      title: "Search stories",
      description: "Full-text search over story headlines in every issue; returns the date and headline of each hit.",
      inputSchema: {
        query: z.string().trim().min(1).max(200).describe("Words to look for"),
        limit: z.number().int().min(1).max(20).default(10).describe("How many hits, 1 to 20"),
      },
      annotations: READ_ONLY,
    },
    guarded("search", async ({ query, limit }) => {
      const hits = await data.search(query, limit);
      if (hits.length === 0) return ok("No matches.");
      return ok(hits.map((h) => `${h.date ?? "undated"}: ${clean(h.headline)}`).join("\n"));
    }),
  );

  server.registerTool(
    "list_threads",
    {
      title: "List threads",
      description: "Lists the stories the digest follows over time, ongoing first: id, label, status and last update.",
      inputSchema: {
        limit: z.number().int().min(1).max(30).default(10).describe("How many threads, 1 to 30"),
      },
      annotations: READ_ONLY,
    },
    guarded("list_threads", async ({ limit }) => {
      const page = await threadIndex(data, undefined, limit);
      const rows = [...page.ongoing, ...page.older].slice(0, limit);
      if (rows.length === 0) return ok("No threads.");
      return ok(rows.map((t) => `${t.id}: ${clean(t.label)} (${t.status}, last updated ${t.updatedAt})`).join("\n"));
    }),
  );

  server.registerTool(
    "get_thread",
    {
      title: "Get a thread",
      description: "Returns one thread as Markdown: its label, status, dated installments and open questions.",
      inputSchema: { id: z.number().int().positive().describe("The thread id from list_threads") },
      annotations: READ_ONLY,
    },
    guarded("get_thread", async ({ id }) => {
      const t = await threadDetail(data, id);
      if (!t) return failed(`There is no thread ${id}.`);
      let out = `# ${clean(t.label)}\n\nStatus: ${t.status}\n`;
      if (t.mergedInto !== null) out += `\nThread ${id} was merged into thread ${t.mergedInto}.\n`;
      out += "\n## Installments\n";
      for (const e of t.entries) {
        out += `\n### ${e.day}: ${clean(e.headline)}\n`;
        if (e.issueDate) out += `\nIssue: ${e.issueDate}\n`;
        for (const f of e.facts) out += `\n- ${f}\n`;
      }
      if (t.openQuestions.length > 0)
        out += `\n## Open questions\n\n${t.openQuestions.map((q) => `- ${q}`).join("\n")}\n`;
      return ok(out);
    }),
  );

  return server;
}

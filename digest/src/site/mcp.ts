import { McpServer } from "@modelcontextprotocol/server";
import { McpRegistrar } from "@orpc/mcp";
import { ORPCError, implement } from "@orpc/server";
import { archiveContract } from "../contracts/archive.ts";
import { stripArticleIds } from "../contracts/leaks.ts";
import { log } from "../log.ts";
import type { SiteConfig } from "./config.ts";
import type { SiteData } from "./data.ts";
import { issueMarkdown } from "./markdown.ts";
import { threadDetail, threadIndex } from "./threads.ts";

interface Ctx {
  data: SiteData;
  digestName: string;
}

const clean = (s: string): string => stripArticleIds(s).replace(/\s+/g, " ").trim();

const UNAVAILABLE = "The archive is unavailable; try again shortly.";

async function guarded<R>(tool: string, run: () => Promise<R>): Promise<R> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof ORPCError) throw e;
    log.error({ site: "mcp", tool, error: String(e) });
    throw new ORPCError("INTERNAL_SERVER_ERROR", { message: UNAVAILABLE });
  }
}

const os = implement(archiveContract).$context<Ctx>();

const router = os.router({
  list_issues: os.list_issues.handler(({ input: { before, limit }, context }) =>
    guarded("list_issues", async () => {
      const rows = await context.data.archive({ before, limit });
      return { issues: rows.map((r) => ({ date: r.date, issueNo: r.issueNo, preheader: clean(r.preheader) })) };
    }),
  ),

  get_issue: os.get_issue.handler(({ input, context, errors }) =>
    guarded("get_issue", async () => {
      const day = input.date === "latest" ? await context.data.latestIssueDate() : input.date;
      if (!day) throw errors.NOT_FOUND({ message: "There are no issues yet." });
      const issue = await context.data.issue(day);
      if (!issue) throw errors.NOT_FOUND({ message: `There is no issue dated ${day}.` });
      if (issue.markdown === null)
        throw errors.NOT_FOUND({ message: `The issue dated ${day} has no Markdown version.` });
      return { date: day, markdown: issueMarkdown(context.digestName, day, issue.markdown) };
    }),
  ),

  search: os.search.handler(({ input: { query, limit }, context }) =>
    guarded("search", async () => {
      const hits = await context.data.search(query, limit);
      return { hits: hits.map((h) => ({ date: h.date ?? null, headline: clean(h.headline) })) };
    }),
  ),

  list_threads: os.list_threads.handler(({ input: { limit }, context }) =>
    guarded("list_threads", async () => {
      const page = await threadIndex(context.data, undefined, limit);
      const rows = [...page.ongoing, ...page.older].slice(0, limit);
      return {
        threads: rows.map((t) => ({ id: t.id, label: clean(t.label), status: t.status, updatedAt: t.updatedAt })),
      };
    }),
  ),

  get_thread: os.get_thread.handler(({ input: { id }, context, errors }) =>
    guarded("get_thread", async () => {
      const t = await threadDetail(context.data, id);
      if (!t) throw errors.NOT_FOUND({ message: `There is no thread ${id}.` });
      return {
        id,
        label: clean(t.label),
        status: t.status,
        mergedInto: t.mergedInto,
        installments: t.entries.map((e) => ({
          day: e.day,
          headline: clean(e.headline),
          issueDate: e.issueDate,
          facts: e.facts,
        })),
        openQuestions: t.openQuestions,
      };
    }),
  ),
});

const registrar = new McpRegistrar(router);

export async function mcpServer(data: SiteData, cfg: Pick<SiteConfig, "digestName">): Promise<McpServer> {
  const server = new McpServer({ name: cfg.digestName, version: "1.0.0" });
  await registrar.register(server, { context: { data, digestName: cfg.digestName } });
  return server;
}

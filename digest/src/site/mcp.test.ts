import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { type SiteData } from "./data.ts";
import { fakeData, testApp } from "./testing.ts";

const data = (over: Partial<SiteData> = {}): SiteData =>
  fakeData({
    archive: async () => [
      {
        date: "2026-09-22",
        preheader: "Rates hold [A12]",
        issueNo: 7,
        must: 3,
        should: 2,
        isMonthStart: false,
        sourceIds: [],
      },
      {
        date: "2026-09-21",
        preheader: "Storm lands",
        issueNo: 6,
        must: 3,
        should: 2,
        isMonthStart: false,
        sourceIds: [],
      },
    ],
    latestIssueDate: async () => "2026-09-22",
    issue: async (d) =>
      d === "2026-09-22" || d === "2026-09-21"
        ? { html: "<p>x</p>", preheader: "p", markdown: `## Story for ${d}\n\nBody text.` }
        : undefined,
    search: async () => [{ headline: "Rates hold steady (A4)", tier: "must", date: "2026-09-22" }],
    threadIndex: async () => ({
      ongoing: [
        {
          id: 5,
          label: "Rate path",
          status: "active",
          updatedAt: "2026-09-22 04:00:00",
          updateCount: 2,
          latestContent: null,
        },
      ],
      older: [],
      olderTotal: 0,
    }),
    mergedInto: async (id) => (id === 4 ? 5 : id === 5 ? null : undefined),
    thread: async (id) =>
      id === 5
        ? {
            label: "Rate path",
            status: "active",
            installments: [
              {
                day: "2026-09-22",
                issueDate: "2026-09-22",
                story: "Rates hold [A9]",
                content: JSON.stringify({ whats_new: [{ fact: "The bank held rates [A9].", sources: ["A9"] }] }),
              },
            ],
            openQuestions: [],
          }
        : undefined,
    ...over,
  });

async function connect(app: Hono, headers: Record<string, string> = {}) {
  const transport = new StreamableHTTPClientTransport(new URL("http://digest.example/mcp"), {
    fetch: async (input, init) => {
      const h = new Headers(init?.headers);
      for (const [k, v] of Object.entries(headers)) h.set(k, v);
      return app.request(input, { ...init, headers: h });
    },
  });
  const client = new Client({ name: "test", version: "1" });
  await client.connect(transport);
  return client;
}

const textOf = (r: unknown): string => (r as { content: { text: string }[] }).content.map((c) => c.text).join("\n");

describe("/mcp", () => {
  it("lists the five read-only tools", async () => {
    const client = await connect(testApp(data()));
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).toSorted()).toEqual([
      "get_issue",
      "get_thread",
      "list_issues",
      "list_threads",
      "search",
    ]);
    for (const t of tools) expect(t.annotations?.readOnlyHint).toBe(true);
  });

  it("get_issue returns the Markdown the .md route serves", async () => {
    const app = testApp(data());
    const client = await connect(app);
    const r = await client.callTool({ name: "get_issue", arguments: { date: "2026-09-21" } });
    const served = await (await app.request("/issues/2026-09-21.md")).text();
    expect(textOf(r)).toBe(served);
    expect(textOf(r).slice(0, 300)).toContain("## Story for 2026-09-21");
  });

  it("get_issue latest returns the newest issue", async () => {
    const client = await connect(testApp(data()));
    expect(textOf(await client.callTool({ name: "get_issue", arguments: { date: "latest" } }))).toContain("2026-09-22");
  });

  it("get_issue on an unknown date is an error result", async () => {
    const client = await connect(testApp(data()));
    const r = await client.callTool({ name: "get_issue", arguments: { date: "2020-01-01" } });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toBe("There is no issue dated 2020-01-01.");
  });

  it("get_thread follows a merge", async () => {
    const client = await connect(testApp(data()));
    const text = textOf(await client.callTool({ name: "get_thread", arguments: { id: 4 } }));
    expect(text).toContain("# Rate path");
    expect(text).toContain("merged into thread 5");
    expect(text).toContain("The bank held rates");
  });

  it("get_thread on an unknown id is an error result", async () => {
    const client = await connect(testApp(data()));
    expect((await client.callTool({ name: "get_thread", arguments: { id: 99 } })).isError).toBe(true);
  });

  it("search returns date and headline", async () => {
    const client = await connect(testApp(data()));
    expect(textOf(await client.callTool({ name: "search", arguments: { query: "rates" } }))).toBe(
      "2026-09-22: Rates hold steady",
    );
  });

  it("list_issues and list_threads list rows", async () => {
    const client = await connect(testApp(data()));
    expect(textOf(await client.callTool({ name: "list_issues", arguments: {} }))).toContain(
      "2026-09-21 (issue 6): Storm lands",
    );
    expect(textOf(await client.callTool({ name: "list_threads", arguments: {} }))).toContain("5: Rate path (active");
  });

  it("rejects inputs out of range", async () => {
    const client = await connect(testApp(data()));
    for (const [name, args] of [
      ["list_issues", { limit: 31 }],
      ["list_issues", { before: "yesterday" }],
      ["search", { query: "" }],
      ["search", { query: "x".repeat(201) }],
      ["search", { query: "x", limit: 21 }],
      ["list_threads", { limit: 0 }],
      ["get_thread", { id: 0 }],
      ["get_issue", { date: "soon" }],
    ] as const) {
      const rejected = await client.callTool({ name, arguments: args }).then(
        (r) => r.isError === true,
        () => true,
      );
      expect(rejected, `${name} ${JSON.stringify(args)}`).toBe(true);
    }
  });

  it("no tool text carries an internal article id", async () => {
    const client = await connect(testApp(data()));
    const calls = [
      ["list_issues", {}],
      ["get_issue", { date: "latest" }],
      ["search", { query: "rates" }],
      ["list_threads", {}],
      ["get_thread", { id: 4 }],
    ] as const;
    for (const [name, args] of calls)
      expect(textOf(await client.callTool({ name, arguments: args }))).not.toMatch(/\bA\d+\b/);
  });

  it("answers the 61st request in a minute from one client with 429", async () => {
    const app = testApp(data());
    const post = () =>
      app.request("/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "x-forwarded-for": "9.9.9.9",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
    for (let i = 0; i < 60; i++) expect((await post()).status).toBe(200);
    expect((await post()).status).toBe(429);
  });

  it("does not allow other methods or CORS", async () => {
    const app = testApp(data());
    for (const method of ["GET", "DELETE"]) {
      const res = await app.request("/mcp", { method, headers: { accept: "text/event-stream" } });
      expect(res.status).toBe(405);
      expect(res.headers.get("allow")).toBe("POST");
      expect(res.headers.get("access-control-allow-origin")).toBeNull();
    }
  });
});

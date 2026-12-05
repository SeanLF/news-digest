import { readFileSync } from "node:fs";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { archiveContract } from "../contracts/archive.ts";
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
const structured = (r: unknown): unknown => (r as { structuredContent: unknown }).structuredContent;
const errorOf = (r: unknown): { code: string; message: string } =>
  z.object({ code: z.string(), message: z.string() }).parse(JSON.parse(textOf(r)));

const matchesOutputSchema = async (tool: keyof typeof archiveContract, value: unknown): Promise<boolean> => {
  const schema = archiveContract[tool]["~orpc"].outputSchemas![0]!;
  const result = await schema["~standard"].validate(value);
  return result.issues === undefined;
};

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
    for (const t of tools) {
      expect(t.annotations).toMatchObject({ readOnlyHint: true, openWorldHint: false });
      expect(t.outputSchema, t.name).toBeDefined();
    }
  });

  it("get_issue returns the Markdown the .md route serves", async () => {
    const app = testApp(data());
    const client = await connect(app);
    const r = await client.callTool({ name: "get_issue", arguments: { date: "2026-09-21" } });
    const served = await (await app.request("/issues/2026-09-21.md")).text();
    expect(structured(r)).toEqual({ date: "2026-09-21", markdown: served });
    expect(JSON.stringify(structured(r))).toContain("## Story for 2026-09-21");
    expect(await matchesOutputSchema("get_issue", structured(r))).toBe(true);
  });

  it("get_issue latest returns the newest issue", async () => {
    const client = await connect(testApp(data()));
    const r = await client.callTool({ name: "get_issue", arguments: { date: "latest" } });
    expect(structured(r)).toMatchObject({ date: "2026-09-22" });
    expect(JSON.stringify(structured(r))).toContain("Story for 2026-09-22");
  });

  it("get_issue on an unknown date is a NOT_FOUND error result with today's message", async () => {
    const client = await connect(testApp(data()));
    const r = await client.callTool({ name: "get_issue", arguments: { date: "2020-01-01" } });
    expect(r.isError).toBe(true);
    expect(errorOf(r)).toMatchObject({ code: "NOT_FOUND", message: "There is no issue dated 2020-01-01." });
  });

  it("get_issue says so when there are no issues yet", async () => {
    const client = await connect(testApp(data({ latestIssueDate: async () => undefined })));
    const r = await client.callTool({ name: "get_issue", arguments: { date: "latest" } });
    expect(errorOf(r)).toMatchObject({ code: "NOT_FOUND", message: "There are no issues yet." });
  });

  it("get_thread follows a merge", async () => {
    const client = await connect(testApp(data()));
    const r = await client.callTool({ name: "get_thread", arguments: { id: 4 } });
    expect(structured(r)).toMatchObject({ id: 4, label: "Rate path", mergedInto: 5 });
    expect(JSON.stringify(structured(r))).toContain("The bank held rates");
    expect(await matchesOutputSchema("get_thread", structured(r))).toBe(true);
  });

  it("get_thread on an unknown id is a NOT_FOUND error result", async () => {
    const client = await connect(testApp(data()));
    const r = await client.callTool({ name: "get_thread", arguments: { id: 99 } });
    expect(r.isError).toBe(true);
    expect(errorOf(r)).toMatchObject({ code: "NOT_FOUND", message: "There is no thread 99." });
  });

  it("search returns date and headline", async () => {
    const client = await connect(testApp(data()));
    const r = await client.callTool({ name: "search", arguments: { query: "rates" } });
    expect(structured(r)).toEqual({ hits: [{ date: "2026-09-22", headline: "Rates hold steady" }] });
    expect(await matchesOutputSchema("search", structured(r))).toBe(true);
  });

  it("list_issues and list_threads list rows", async () => {
    const client = await connect(testApp(data()));
    const issues = await client.callTool({ name: "list_issues", arguments: {} });
    expect(structured(issues)).toMatchObject({
      issues: [
        { date: "2026-09-22", issueNo: 7, preheader: "Rates hold" },
        { date: "2026-09-21", issueNo: 6, preheader: "Storm lands" },
      ],
    });
    expect(await matchesOutputSchema("list_issues", structured(issues))).toBe(true);
    const threads = await client.callTool({ name: "list_threads", arguments: {} });
    expect(structured(threads)).toMatchObject({ threads: [{ id: 5, label: "Rate path", status: "active" }] });
    expect(await matchesOutputSchema("list_threads", structured(threads))).toBe(true);
  });

  it("an empty archive lists no issues", async () => {
    const client = await connect(testApp(data({ archive: async () => [] })));
    expect(structured(await client.callTool({ name: "list_issues", arguments: {} }))).toEqual({ issues: [] });
  });

  it("a failing store answers with the generic unavailable message and leaks nothing", async () => {
    const client = await connect(
      testApp(
        data({
          archive: async () => {
            throw new Error("connection to 10.0.0.5 refused");
          },
        }),
      ),
    );
    const r = await client.callTool({ name: "list_issues", arguments: {} });
    expect(r.isError).toBe(true);
    expect(errorOf(r).message).toBe("The archive is unavailable; try again shortly.");
    expect(textOf(r)).not.toContain("10.0.0.5");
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
    for (const [name, args] of calls) {
      const r = await client.callTool({ name, arguments: args });
      expect(textOf(r)).not.toMatch(/\bA\d+\b/);
      expect(JSON.stringify(structured(r))).not.toMatch(/\bA\d+\b/);
    }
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

describe("the oRPC MCP beta", () => {
  it("runs the @orpc/mcp the site was checked against, so a bump of the beta is a deliberate change", () => {
    expect(
      JSON.parse(readFileSync(new URL("../../node_modules/@orpc/mcp/package.json", import.meta.url), "utf8")),
    ).toMatchObject({ version: "2.0.0-beta.54" });
  });
});

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadAssets, renderWeb, type RenderInput, type Selections } from "../render/render.ts";
import { normalizeDocument, normalizeFragment } from "../render/normalized-dom.ts";
import type { IssueRowData, SiteData, ThreadSummaryData } from "./data.ts";
import { fakeData, testApp, testConfig } from "./testing.ts";

const REPO = new URL("../../../", import.meta.url).pathname;
const DIR = new URL("./fixtures/pages-normalized/", import.meta.url);
const assets = loadAssets({ templates: `${REPO}digest/templates`, design: `${REPO}design` });
const selections = (name: string) =>
  JSON.parse(
    readFileSync(new URL(`../render/fixtures/${name}_selections.json`, import.meta.url), "utf8"),
  ) as Selections;
const issueHtml = (name: string, digestName = "Digest"): string => {
  const input: RenderInput = {
    selections: selections(name),
    now: new Date("2026-09-18T10:42:40Z"),
    issueNo: 277,
    env: {
      digestName,
      digestDomain: "digest.example",
      archiveUrl: "https://digest.example",
      authorName: "Sean",
      authorUrl: "https://author.example/",
    },
    assets,
  };
  return renderWeb(input);
};

const rows: IssueRowData[] = Array.from({ length: 31 }, (_, i) => {
  const day = 28 - (i % 28);
  const month = i < 28 ? "09" : "08";
  return {
    date: `2026-${month}-${String(day).padStart(2, "0")}`,
    preheader: i === 3 ? 'A <tricky> & "quoted" preheader' : `Preheader number ${i}`,
    issueNo: 300 - i,
    must: 3,
    should: 11,
    isMonthStart: i === 0 || i === 28,
    sourceIds:
      i % 4 === 0
        ? []
        : ["al_jazeera", "ars_technica", "al_monitor", "fox_news", "bbc_world", "reuters"].slice(0, 1 + (i % 6)),
  };
});

const summary = (id: number, status: string, label: string, content: string | null): ThreadSummaryData => ({
  id,
  label,
  status,
  updatedAt: `2026-09-${String(10 + id).padStart(2, "0")}T10:00:00Z`,
  updateCount: id,
  latestContent: content,
});
const whatsNew = (...facts: string[]) => JSON.stringify({ whats_new: facts.map((fact) => ({ fact, sources: [] })) });

const richData = (): SiteData =>
  fakeData({
    indexMeta: async () => ({ total: 1234, firstDate: "2025-01-02", newestDate: rows[0]!.date, totalStories: 17_654 }),
    archive: async (q) => (q.year !== undefined ? rows.slice(0, 5) : q.before ? rows.slice(5, 12) : rows),
    issue: async (d) => {
      if (d === "2026-09-28") return { html: issueHtml("run349"), preheader: "A day's <news>", markdown: null };
      if (d === "2026-09-27") return { html: issueHtml("kitchensink"), preheader: "Kitchen", markdown: "# md" };
      if (d === "2026-09-26")
        return {
          html: "<html><head></head><body><h1>Old</h1><p>Legacy.</p></body></html>",
          preheader: "Legacy",
          markdown: null,
        };
      return undefined;
    },
    latestIssueDate: async () => "2026-09-28",
    search: async (q) =>
      q === "none"
        ? []
        : [
            { headline: "A headline about <rates> & more", tier: "must_know", date: "2026-09-01" },
            { headline: "Brief about rates", tier: "should_know", date: "2026-08-30" },
            { headline: "Unlinked about rates", tier: "other_tier", date: null },
            { headline: "No tier about rates", tier: "", date: "2026-08-29" },
          ],
    threadIndex: async (before) => ({
      ongoing: before
        ? []
        : [
            summary(1, "active", "Running <story> & more", whatsNew("The latest development.")),
            summary(2, "active", "Second running story", null),
          ],
      older: [
        summary(3, "dormant", "An older story", whatsNew("Something old.")),
        summary(4, "dormant", "Another older story", whatsNew("Old again.")),
        summary(5, "dormant", "One more", null),
      ],
      olderTotal: 9,
    }),
    mergedInto: async (id) => (id === 1 || id === 2 || id === 3 ? null : undefined),
    thread: async (id) =>
      id === 1
        ? {
            label: "Running <story> & more",
            status: "active",
            installments: [
              {
                day: "2026-09-12",
                issueDate: "2026-09-12",
                story: "Talks resume",
                content: whatsNew("They met.", "They agreed & parted."),
                headlines: ["Talks resume in Oslo"],
                pageAnchors: ["talks-resume-in-oslo"],
              },
              { day: "2026-09-11", issueDate: null, story: "", content: null, headlines: [], pageAnchors: [] },
              {
                day: "2026-09-10",
                issueDate: "2026-09-10",
                story: "Talks begin",
                content: whatsNew("They sat."),
                headlines: [],
                pageAnchors: [],
              },
            ],
            openQuestions: [
              { question: "What happens next?", raisedContent: null },
              { question: "Who pays?", raisedContent: null },
            ],
          }
        : id === 2
          ? { label: "Fresh thread", status: "dormant", installments: [], openQuestions: [] }
          : id === 3
            ? {
                label: "Single",
                status: "dormant",
                installments: [
                  {
                    day: "2026-09-01",
                    issueDate: "2026-09-01",
                    story: "Only one",
                    content: whatsNew("One fact."),
                    headlines: [],
                    pageAnchors: [],
                  },
                ],
                openQuestions: [],
              }
            : undefined,
    stats: async () => ({
      sourceHealth: [
        { sourceId: "al_jazeera", total: 100, successes: 100 },
        { sourceId: "ars_technica", total: 100, successes: 85 },
        { sourceId: "al_monitor", total: 100, successes: 40 },
        { sourceId: "unknown_source", total: 3, successes: 3 },
      ],
      sourceUsage: [
        { sourceId: "al_jazeera", tier: "must_know", count: 30 },
        { sourceId: "ars_technica", tier: "should_know", count: 12 },
        { sourceId: "al_monitor", tier: "should_know", count: 2 },
        { sourceId: "bbc_world", tier: "must_know", count: 20 },
        { sourceId: "reuters", tier: "must_know", count: 1 },
        { sourceId: "fox_news", tier: "must_know", count: 7 },
        { sourceId: "wsj", tier: "should_know", count: 3 },
      ],
      recentRuns: [
        { runAt: "2026-09-22T10:25:01Z", articlesKept: 120, recipients: 40, apiCostUsd: 3.456 },
        { runAt: "2026-09-21T10:25:01Z", articlesKept: 110, recipients: 39, apiCostUsd: null },
        { runAt: "2026-09-20T10:25:01Z", articlesKept: 100, recipients: 38, apiCostUsd: 2.5 },
        { runAt: "2026-09-19T10:25:01Z", articlesKept: 90, recipients: 37, apiCostUsd: 4 },
      ],
      dedup: { count: 4, avg: 0.9, min: 0.8, max: 0.95 },
      neverSelected: ["bbc_world", "x<y"],
      cost: { runs: 4, keptTotal: 420, costTotal: 9.956, shippedTotal: 70, recipientsLatest: 40 },
    }),
  });

const FULL = {
  RESEND_API_KEY: "key",
  RESEND_AUDIENCE_ID: "aud",
  SUBSCRIBE_TOKEN_SECRET: "secret",
  RESEND_FROM: "digest@digest.example",
  CONTACT_EMAIL: "hello@digest.example",
  SOURCE_URL: "https://github.example/digest",
  HOMEPAGE_URL: "https://home.example/",
};

type Kind = "page" | "fragment";
interface Case {
  name: string;
  path: string;
  config?: "full";
  data?: () => SiteData;
  kind?: Kind;
}

const CASES: Case[] = [
  { name: "index", path: "/", config: "full" },
  { name: "index-plain", path: "/" },
  { name: "index-empty", path: "/", data: () => fakeData() },
  { name: "index-empty-subscribe", path: "/", config: "full", data: () => fakeData() },
  { name: "index-before", path: "/?before=2026-09-20", config: "full" },
  { name: "index-year", path: "/?year=2026", config: "full" },
  { name: "index-notice-subscribed", path: "/?subscribed=1", config: "full" },
  { name: "index-notice-pending", path: "/?pending=1", config: "full" },
  { name: "index-notice-invalid", path: "/?subscribe_invalid=1", config: "full" },
  { name: "index-notice-ratelimited", path: "/?subscribe_ratelimited=1", config: "full" },
  { name: "index-notice-error", path: "/?subscribe_error=1", config: "full" },
  { name: "archive-fragment", path: "/archive", kind: "fragment" },
  { name: "archive-fragment-before", path: "/archive?before=2026-09-20&limit=3", kind: "fragment" },
  { name: "issue-run349", path: "/issues/2026-09-28", config: "full" },
  { name: "issue-kitchensink", path: "/issues/2026-09-27" },
  { name: "issue-legacy", path: "/issues/2026-09-26", config: "full" },
  { name: "sources", path: "/sources", config: "full" },
  { name: "sources-plain", path: "/sources" },
  { name: "threads", path: "/threads", config: "full" },
  { name: "threads-plain", path: "/threads" },
  { name: "threads-empty", path: "/threads", data: () => fakeData() },
  { name: "threads-deep", path: "/threads?before=2026-09-15T00:00:00&before_id=9&limit=2", config: "full" },
  {
    name: "threads-more-fragment",
    path: "/threads/more?before=2026-09-15T00:00:00&before_id=9&limit=2",
    kind: "fragment",
  },
  { name: "thread-1", path: "/thread/1", config: "full" },
  { name: "thread-2", path: "/thread/2" },
  { name: "thread-3", path: "/thread/3", config: "full" },
  { name: "stats", path: "/stats", config: "full" },
  { name: "stats-7-plain", path: "/stats?days=7" },
  { name: "stats-empty", path: "/stats?days=90", data: () => fakeData() },
  { name: "search-none", path: "/search" },
  { name: "search-results", path: "/search?q=rates", config: "full" },
  { name: "search-no-results", path: "/search?q=none" },
  { name: "feedback", path: "/feedback", config: "full" },
  { name: "feedback-plain", path: "/feedback" },
  { name: "not-found", path: "/no/such/page", config: "full" },
  { name: "not-found-plain", path: "/no/such/page" },
  { name: "no-issue", path: "/issues/2026-01-01", config: "full" },
  { name: "embed-lead", path: "/embed/lead", config: "full", data: () => embedData("kitchensink") },
  { name: "embed-lead-run349", path: "/embed/lead", data: () => embedData("run349") },
  { name: "embed-empty", path: "/embed/lead", data: () => fakeData() },
];

function embedData(name: string): SiteData {
  return fakeData({
    archive: async () => [rows[0]!],
    issue: async () => ({ html: issueHtml(name, "Sean's Daily Digest"), preheader: "p", markdown: null }),
  });
}

const fixturePath = (name: string) => new URL(`${name}.json`, DIR);

describe("every page the site serves keeps its elements, attributes and text", () => {
  for (const c of CASES) {
    it(c.name, async () => {
      const cfg = testConfig(c.config === "full" ? FULL : {});
      const res = await testApp(c.data?.() ?? richData(), { cfg }).request(c.path);
      const body = await res.text();
      const actual = {
        status: res.status,
        ...((c.kind ?? "page") === "page"
          ? normalizeDocument(body, { trimStyleSemicolon: true, hoistedHead: true })
          : normalizeFragment(body, { trimStyleSemicolon: true, hoistedHead: true })),
      };
      if (process.env["PAGES_PARITY_WRITE"]) {
        mkdirSync(DIR, { recursive: true });
        writeFileSync(fixturePath(c.name), `${JSON.stringify(actual, null, 1)}\n`);
      }
      expect(actual).toEqual(JSON.parse(readFileSync(fixturePath(c.name), "utf8")));
    });
  }
});

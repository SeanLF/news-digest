import axe from "axe-core";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { loadAssets, renderEmail, renderWeb, type Selections } from "../render/render.ts";
import type { IssueRowData, ThreadSummaryData } from "./data.ts";
import { fakeData, testApp } from "./testing.ts";
import * as blobs from "./pages/blobs.ts";

const REPO = new URL("../../../", import.meta.url).pathname;
const DATE = "2026-09-01";
const OPTIONS: axe.RunOptions = {
  runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
  rules: { "color-contrast": { enabled: false } },
};

const renderInput = () => ({
  selections: JSON.parse(
    readFileSync(new URL("../render/fixtures/edge_selections.json", import.meta.url), "utf8"),
  ) as Selections,
  now: new Date("2026-09-18T10:42:40Z"),
  issueNo: 277,
  env: {
    digestName: "Digest",
    digestDomain: "news.example",
    archiveUrl: "https://news.example",
    authorName: "Sean",
    authorUrl: "https://author.example/",
  },
  assets: loadAssets({ templates: `${REPO}digest/templates`, design: `${REPO}design` }),
});

const violationsOf = async (html: string, options: axe.RunOptions): Promise<string[]> => {
  const dom = new JSDOM(html, { runScripts: "outside-only", url: "https://digest.example/" });
  const win = dom.window as unknown as Window & { axe: typeof axe; eval: (code: string) => unknown };
  win.eval(axe.source);
  const results = await win.axe.run(dom.window.document.documentElement, options);
  dom.window.close();
  return results.violations.map(
    (v) =>
      `${v.id} (${v.impact ?? "n/a"}): ${v.help}; ${v.nodes.length} node(s), first ${JSON.stringify(v.nodes[0]?.target)}`,
  );
};

const row: IssueRowData = {
  date: DATE,
  preheader: "A day's news",
  issueNo: 277,
  must: 3,
  should: 11,
  isMonthStart: false,
  sourceIds: [],
};
const summary: ThreadSummaryData = {
  id: 1,
  label: "A running story",
  status: "active",
  updatedAt: "2026-09-01T10:00:00Z",
  updateCount: 1,
  latestContent: "The latest development.",
};

const data = () =>
  fakeData({
    indexMeta: async () => ({ total: 1, firstDate: DATE, newestDate: DATE, totalStories: 14 }),
    archive: async () => [row],
    issue: async (d) =>
      d === DATE ? { html: renderWeb(renderInput()), preheader: "A day's news", markdown: null } : undefined,
    latestIssueDate: async () => DATE,
    search: async () => [{ headline: "A headline about rates", tier: "must_know", date: DATE }],
    threadIndex: async () => ({ ongoing: [summary], older: [], olderTotal: 0 }),
    mergedInto: async () => null,
    thread: async (id) =>
      id === 1
        ? {
            label: "A running story",
            status: "active",
            installments: [
              {
                day: DATE,
                issueDate: DATE,
                story: "A story",
                content: "What happened.",
                headlines: [],
                pageAnchors: [],
              },
            ],
            openQuestions: [{ question: "What happens next?", raisedContent: "It is unclear." }],
          }
        : undefined,
  });

describe("accessibility", () => {
  const PATHS = [
    "/",
    "/?subscribed",
    `/issues/${DATE}`,
    "/sources",
    "/threads",
    "/thread/1",
    "/stats",
    "/search?q=rates",
  ];

  it.each(PATHS)("%s passes axe's WCAG 2.1 A/AA rules (contrast checked elsewhere)", async (path) => {
    const res = await testApp(data()).request(path);
    expect(res.status).toBe(200);
    expect(await violationsOf(await res.text(), OPTIONS)).toEqual([]);
  });

  it.each([...PATHS, "/feedback", "/no-such-page"])(
    "%s gives #main tabindex=-1 so the skip link can move focus",
    async (path) => {
      const res = await testApp(data()).request(path);
      expect(res.status).toBe(path === "/no-such-page" ? 404 : 200);
      const main = new JSDOM(await res.text()).window.document.querySelector("#main");
      expect(main?.getAttribute("tabindex")).toBe("-1");
    },
  );

  it("gives the story rail a visible :focus-visible outline instead of outline:none", () => {
    expect(blobs.railCss).not.toContain("outline:none");
    expect(blobs.railCss).toMatch(
      /\.rail a:focus-visible\{[^}]*outline:2px solid var\(--accent-ink\);outline-offset:2px/,
    );
  });

  it("uses no undefined --ruby in the site CSS blobs", () => {
    const css = Object.values(blobs)
      .filter((v): v is string => typeof v === "string")
      .join("\n");
    expect(css).not.toContain("var(--ruby");
    expect(blobs.skipLinkCss).toContain("var(--accent-ink)");
  });

  it.each([blobs.indexJs, blobs.threadsJs])("skips view transitions when reduced motion is preferred", (js) => {
    expect(js).toContain("matchMedia('(prefers-reduced-motion: reduce)').matches");
  });

  it("keeps focus on the load-more control instead of moving it to the first new row", () => {
    expect(blobs.indexJs).not.toContain("focusFirstNew");
    expect(blobs.indexJs).not.toContain(".focus()");
    expect(blobs.threadsJs).not.toContain(".focus()");
  });

  it("the rendered email passes axe's WCAG 2.1 A/AA rules, minus landmarks and contrast", async () => {
    const html = await renderEmail(renderInput());
    const options = { ...OPTIONS, rules: { "color-contrast": { enabled: false }, region: { enabled: false } } };
    expect(await violationsOf(html, options)).toEqual([]);
  });
});

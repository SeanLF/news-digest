import { existsSync } from "node:fs";
import { siteApp, type SiteDeps } from "./app.ts";
import { loadAssets } from "./assets.ts";
import { type SiteConfig, siteConfig } from "./config.ts";
import type { SiteData } from "./data.ts";
import { renderWeb, type Selections } from "../render/render.ts";
import { loadCatalogue } from "./sources.ts";

const firstOf = (...paths: string[]): string => paths.find((p) => existsSync(p)) ?? paths[0]!;
export const DESIGN_DIR = firstOf("/app/design", new URL("../../../design", import.meta.url).pathname);
export const SOURCES_FILE = new URL("../../catalogue/sources.json", import.meta.url).pathname;

export const testConfig = (env: Record<string, string> = {}): SiteConfig =>
  siteConfig({
    DIGEST_NAME: "News Digest",
    DIGEST_DOMAIN: "digest.example",
    DESIGN_DIR,
    SOURCES_FILE,
    RESEND_BASE_URL: "http://resend-fake.test",
    ...env,
  });

export function testApp(data: SiteData, over: Partial<SiteDeps> = {}) {
  const cfg = over.cfg ?? testConfig();
  return siteApp({
    cfg,
    assets: loadAssets(cfg.designDir),
    catalogue: loadCatalogue(cfg.sourcesFile),
    data,
    mail: undefined,
    now: () => new Date("2026-09-23T12:00:00Z"),
    ...over,
  });
}

const none = async (): Promise<undefined> => undefined;
export function fakeData(over: Partial<SiteData> = {}): SiteData {
  return {
    indexMeta: async () => ({ total: 0, firstDate: null, newestDate: null, totalStories: 0 }),
    archive: async () => [],
    issue: none,
    latestIssueDate: none,
    feed: async () => [],
    search: async () => [],
    threadIndex: async () => ({ ongoing: [], older: [], olderTotal: 0 }),
    mergedInto: none,
    thread: none,
    stats: async () => ({
      sourceHealth: [],
      sourceUsage: [],
      recentRuns: [],
      dedup: { count: 0, avg: null, min: null, max: null },
      neverSelected: [],
      cost: { runs: 0, keptTotal: 0, costTotal: 0, shippedTotal: 0, recipientsLatest: 0 },
    }),
    ping: async () => undefined,
    ...over,
  };
}

export const renderedIssue = (
  selections: Selections = { must_know: [], should_know: [] },
  env: { authorName: string } = { authorName: "Sean" },
): string =>
  renderWeb({
    selections,
    now: new Date("2026-09-01T10:00:00Z"),
    issueNo: 1,
    env: {
      digestName: "News Digest",
      digestDomain: "digest.example",
      archiveUrl: "https://digest.example",
      authorUrl: "https://author.example/",
      ...env,
    },
    assets: { styles: "body{}", tokens: "" },
  });

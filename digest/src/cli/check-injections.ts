import { loadAssets } from "../site/assets.ts";
import { siteConfig } from "../site/config.ts";
import type { SiteData } from "../site/data.ts";
import type { PageCtx } from "../site/pages/chrome.ts";
import { renderIssue } from "../site/pages/issue.ts";
import { siteStore } from "../site/store.ts";
import { dbUrl, openDb } from "../store/db.ts";

export interface Miss {
  date: string;
  needles: string[];
  error?: string;
}

export async function checkInjections(ctx: PageCtx, dates: string[], issue: SiteData["issue"]): Promise<Miss[]> {
  const checked: PageCtx = { ...ctx, cfg: { ...ctx.cfg, contactEmail: ctx.cfg.contactEmail ?? "check@invalid" } };
  const misses: Miss[] = [];
  for (const date of dates) {
    const stored = await issue(date);
    if (!stored) {
      misses.push({ date, needles: [], error: "no stored issue" });
      continue;
    }
    const { missed } = renderIssue(checked, date, stored, "");
    if (missed.length) misses.push({ date, needles: missed });
  }
  return misses;
}

if (process.argv[1]?.endsWith("check-injections.js")) {
  const cfg = siteConfig({ ...process.env, RESEND_API_KEY: "", RESEND_AUDIENCE_ID: "" });
  const db = openDb(dbUrl());
  const dates = (await db.all<{ date: string }>("SELECT DISTINCT issue_date::text AS date FROM issues ORDER BY 1")).map(
    (r) => r.date,
  );
  const store = siteStore(db);
  const misses = await checkInjections({ cfg, assets: loadAssets(cfg.designDir) }, dates, (d) => store.issue(d));
  for (const m of misses) console.log(JSON.stringify(m));
  console.log(`check-injections: ${dates.length} issues rendered, ${misses.length} with a missed injection`);
  process.exit(misses.length ? 1 : 0);
}

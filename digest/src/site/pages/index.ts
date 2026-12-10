import { createElement as h, Fragment, type ReactNode } from "react";
import { type ArchivePage, IssueRows } from "../archive.ts";
import { subscriptionsEnabled } from "../config.ts";
import type { IndexMeta } from "../data.ts";
import { jsonLdBody, siteJsonLd } from "../jsonld.ts";
import { formatDayMonthYear, thousands } from "../text.ts";
import { indexCss, indexJs } from "./blobs.ts";
import {
  Brand,
  Document,
  HiddenPointer,
  type PageCtx,
  Parts,
  dataAttrs,
  documentMarkup,
  indexChrome,
  raw,
} from "./chrome.ts";

const NOTICES: Record<string, { tone: "ok" | "bad"; text: string }> = {
  subscribed: { tone: "ok", text: "Subscribed. The next issue will land in your inbox." },
  pending: {
    tone: "ok",
    text: "Almost there — check your inbox (and your spam folder, just in case) and click the link to confirm your subscription.",
  },
  subscribe_invalid: { tone: "bad", text: "That address looks invalid or disposable — please try a different email." },
  subscribe_ratelimited: { tone: "bad", text: "Too many attempts — please try again in a little while." },
  subscribe_error: { tone: "bad", text: "That didn't go through — something failed on our end. Please try again." },
};

export type IndexScope = { kind: "all" } | { kind: "before"; before: string } | { kind: "year"; year: number };

function Notice({ notice }: { notice: string }): ReactNode {
  const n = NOTICES[notice];
  if (!n) return null;
  return h(
    "p",
    { className: `notice ${n.tone}`, role: n.tone === "ok" ? "status" : "alert" },
    h("span", { className: "ni", "aria-hidden": "true" }, n.tone === "ok" ? "✓" : "✕"),
    ` ${n.text}`,
  );
}

function LoadMore({ hasMore, next }: { hasMore: boolean; next: string }): ReactNode {
  return h(
    "div",
    { className: "loadmore", id: "loadmore" },
    hasMore
      ? h(
          "a",
          { className: "btn secondary", id: "loadMore", rel: "next", href: `/?before=${next}` },
          "Load older issues",
        )
      : null,
    h("p", { className: "loadmore-status", role: "status", "aria-live": "polite" }),
  );
}

function Segment({ seg, active, label }: { seg: string; active: string; label: string }): ReactNode {
  return h("button", { type: "button", ...dataAttrs({ "data-seg": seg }), "aria-pressed": seg === active }, label);
}

function Toolbar({ meta, segment }: { meta: IndexMeta; segment: string }): ReactNode {
  return h(
    Fragment,
    null,
    h(
      "div",
      { className: "toolbar" },
      h(
        "form",
        { className: "search", role: "search", action: "/search", method: "get" },
        h("input", {
          type: "search",
          name: "q",
          placeholder: "Search past headlines…",
          "aria-label": "Search past headlines",
        }),
      ),
    ),
    h(
      "div",
      { className: "browse" },
      h(
        "div",
        { className: "seg", role: "group", "aria-label": "Filter by period" },
        h(Segment, { seg: "all", active: segment, label: "All" }),
        h(Segment, { seg: "year", active: segment, label: "This year" }),
        h(Segment, { seg: "recent", active: segment, label: "Recent" }),
      ),
      h(
        "label",
        { className: "datejump" },
        h("span", null, "Jump to"),
        h("input", {
          type: "date",
          id: "dateJump",
          min: meta.firstDate ?? "",
          max: meta.newestDate ?? "",
          "aria-label": "Jump to a date",
        }),
      ),
    ),
    h(
      "div",
      { className: "listhead" },
      h("span", null, "Issue"),
      h("span", null, "In this issue"),
      h("span", { className: "r" }, "Sources"),
    ),
  );
}

function SubscribeBand(): ReactNode {
  return h(
    "section",
    { className: "subband", id: "subscribe" },
    h(
      "div",
      { className: "copy" },
      h("h2", null, "Get it in your inbox"),
      h("p", null, "One briefing each morning. Free, no tracking, unsubscribe anytime."),
    ),
    h(
      "form",
      { method: "post", action: "/subscribe", "aria-label": "Subscribe" },
      h("input", {
        type: "email",
        name: "email",
        placeholder: "your@email.com",
        required: true,
        "aria-label": "Email address",
      }),
      h("button", { className: "btn primary", type: "submit" }, "Subscribe"),
    ),
  );
}

interface IndexBodyProps {
  ctx: PageCtx;
  meta: IndexMeta;
  scope: IndexScope;
  page: ArchivePage | undefined;
  notice: string;
  markdownUrl: string;
}

function IndexBody({ ctx, meta, scope, page, notice, markdownUrl }: IndexBodyProps): ReactNode {
  const subs = subscriptionsEnabled(ctx.cfg);
  const hasIssues = meta.total > 0 && page !== undefined;
  let list: ReactNode;
  let more: ReactNode = null;
  let segment = "all";
  const ul = (rows: ReactNode) =>
    h("ul", { className: "index", id: "index", ...dataAttrs({ "data-total": meta.total }) }, rows);
  if (!hasIssues) {
    list = h(
      "p",
      { className: "empty" },
      `No issues published yet. The first digest lands after the next morning run${subs ? " — subscribe below and it'll be in your inbox." : "."}`,
    );
  } else if (scope.kind === "year") {
    list = ul(h(IssueRows, { rows: page.issues, today: null }));
    more = h(LoadMore, { hasMore: false, next: "" });
    segment = "year";
  } else if (scope.kind === "before") {
    list = ul(h(IssueRows, { rows: page.issues, today: null }));
    more = [
      h(LoadMore, { key: "more", hasMore: page.hasMore, next: page.nextBefore ?? "" }),
      h(
        "p",
        { key: "back", style: { textAlign: "center", marginTop: "16px" } },
        h("a", { href: "/" }, "↑ Back to the newest issues"),
      ),
    ];
  } else {
    list = ul(h(IssueRows, { rows: page.issues, today: meta.newestDate }));
    more = h(LoadMore, { hasMore: page.hasMore, next: page.nextBefore ?? "" });
  }
  return h(
    "main",
    { id: "main", tabIndex: -1 },
    h(HiddenPointer, { url: markdownUrl }),
    h(Notice, { notice }),
    hasIssues ? h(Toolbar, { meta, segment }) : null,
    list,
    more,
    subs ? h(SubscribeBand) : null,
  );
}

export function indexPage(
  ctx: PageCtx,
  meta: IndexMeta,
  scope: IndexScope,
  page: ArchivePage | undefined,
  notice: string,
  markdownUrl: string,
): string {
  const masthead = h(
    "header",
    { className: "masthead" },
    h("h1", { className: "brand" }, h(Brand, { name: ctx.cfg.digestName })),
    h(
      "div",
      { className: "sub" },
      h(
        "span",
        { className: "kicker" },
        h(Parts, { parts: [["Geopolitics"], ["Tech"], ["Privacy"], ["All sides, no fluff"]] }),
      ),
      h(
        "span",
        { className: "stat" },
        h(Parts, {
          parts: [
            [h("b", null, meta.total), " issues"],
            [`since ${meta.firstDate ? formatDayMonthYear(meta.firstDate) : ""}`],
            [h("b", null, thousands(meta.totalStories)), " stories"],
          ],
        }),
      ),
    ),
  );
  return documentMarkup(
    h(
      Document,
      {
        ctx,
        title: ctx.cfg.digestName,
        description: "Daily briefing on geopolitics, tech, and privacy. All sides. No fluff.",
        pageCss: indexCss,
        extraHead: [
          h("link", { key: "md", rel: "alternate", type: "text/markdown", href: "/index.md" }),
          h("script", { key: "ld", type: "application/ld+json", ...raw(jsonLdBody(siteJsonLd(ctx.cfg))) }),
        ],
        scripts: [indexJs],
        chrome: indexChrome(ctx.cfg),
      },
      masthead,
      h(IndexBody, { ctx, meta, scope, page, notice, markdownUrl }),
    ),
  );
}

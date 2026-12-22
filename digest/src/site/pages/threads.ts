import { createElement as h, Fragment, type ReactNode } from "react";
import {
  isRecurring,
  type ThreadDetail,
  type ThreadEntry,
  type ThreadIndexPage,
  type ThreadSummary,
} from "../threads.ts";
import { formatDayMonthYear } from "../text.ts";
import { threadCss, threadsCss, threadsJs } from "./blobs.ts";
import {
  Brand,
  Document,
  type PageCtx,
  SubMasthead,
  TAGLINE_ALL,
  dataAttrs,
  documentMarkup,
  markup,
  subChrome,
} from "./chrome.ts";

const statusParts = (status: string, updateCount: number): [string, string] =>
  status !== "active" ? ["dorm", "Dormant"] : isRecurring(updateCount) ? ["on", "Ongoing"] : ["dorm", "Seen once"];
const tsDate = (ts: string): string => formatDayMonthYear(ts.slice(0, 10));

function ThreadRow({ t }: { t: ThreadSummary }): ReactNode {
  const [cls, label] = statusParts(t.status, t.updateCount);
  return h(
    "li",
    null,
    h(
      "a",
      { href: `/thread/${t.id}` },
      h("span", { className: `mk ${cls}`, "aria-hidden": "true" }),
      h(
        "span",
        { className: "tl" },
        h("span", { className: "lbl" }, t.label),
        t.summary ? h("span", { className: "last" }, t.summary) : null,
      ),
      h(
        "span",
        { className: "meta" },
        h("span", { className: `st ${cls}` }, label),
        h(
          "span",
          { className: "upd" },
          `${tsDate(t.updatedAt)} · ${t.updateCount} update${t.updateCount === 1 ? "" : "s"}`,
        ),
      ),
    ),
  );
}

function ThreadSection({
  rows,
  label,
  total,
  id,
}: {
  rows: ThreadSummary[];
  label: string;
  total: number;
  id: string;
}): ReactNode {
  if (!rows.length) return null;
  return h(
    "section",
    null,
    h(
      "div",
      { className: "sec-h" },
      h("h2", null, label),
      h("span", { className: "ct" }, `${total} ${total === 1 ? "thread" : "threads"}`),
    ),
    h(
      "ul",
      { className: "threads", id, ...dataAttrs({ "data-total": total }) },
      ...rows.map((t) => h(ThreadRow, { t })),
    ),
  );
}

function Sentinel({ next }: { next: ThreadIndexPage["nextBefore"] }): ReactNode {
  return next
    ? h("li", {
        className: "more-sentinel",
        hidden: true,
        ...dataAttrs({ "data-next-before": next.updatedAt, "data-next-id": next.id }),
      })
    : null;
}

export const threadsFragment = (page: ThreadIndexPage): string =>
  markup(h(Fragment, null, ...page.older.map((t) => h(ThreadRow, { t })), h(Sentinel, { next: page.nextBefore })));

export function threadsPage(ctx: PageCtx, page: ThreadIndexPage, deep: boolean): string {
  const empty = !page.ongoing.length && !page.seenOnce.length && !page.older.length;
  const more = page.nextBefore
    ? h(
        "div",
        { className: "loadmore", id: "loadmore" },
        h(
          "a",
          {
            className: "btn secondary",
            id: "loadMore",
            rel: "next",
            href: `/threads?before=${encodeURIComponent(page.nextBefore.updatedAt)}&before_id=${page.nextBefore.id}`,
          },
          "Load older threads",
        ),
        h("p", { className: "loadmore-status", role: "status", "aria-live": "polite" }),
      )
    : null;
  const back = deep
    ? h(
        "p",
        { style: { textAlign: "center", marginTop: "16px" } },
        h("a", { href: "/threads" }, "↑ Back to the newest threads"),
      )
    : null;
  const body = empty
    ? h(
        "p",
        { className: "empty" },
        "No threads yet — evolving stories appear here once the digest starts tracking them across days.",
      )
    : h(
        Fragment,
        null,
        h(ThreadSection, { rows: page.ongoing, label: "Ongoing", total: page.ongoing.length, id: "ongoing-threads" }),
        h(ThreadSection, {
          rows: page.seenOnce,
          label: "Seen once so far",
          total: page.seenOnce.length,
          id: "seen-once-threads",
        }),
        h(ThreadSection, { rows: page.older, label: "Earlier", total: page.olderTotal, id: "older-threads" }),
        more,
        back,
      );
  return documentMarkup(
    h(
      Document,
      {
        ctx,
        title: ctx.cfg.digestName,
        description: "Ongoing stories the digest is tracking across days.",
        pageCss: threadsCss,
        scripts: [threadsJs],
        chrome: subChrome(
          ctx.cfg,
          "threads",
          "/threads",
          "A thread groups a story's daily updates. It is ongoing from its second one.",
        ),
      },
      h(SubMasthead, {
        name: ctx.cfg.digestName,
        title: "Threads",
        kicker: [["Ongoing stories, tracked across days"]],
        stat: [
          [h("b", null, page.ongoing.length), " ongoing"],
          [h("b", null, page.seenOnce.length), " seen once"],
          [h("b", null, page.olderTotal), " earlier"],
        ],
      }),
      h("main", { id: "main", tabIndex: -1 }, body),
    ),
  );
}

function When({ e, label }: { e: ThreadEntry; label?: string }): ReactNode {
  const day = formatDayMonthYear(e.day);
  return h(
    "div",
    { className: "when" },
    h("span", { className: "date" }, label ? `${label} · ${day}` : day),
    e.issueDate
      ? h(
          "a",
          { className: "issue", href: `/issues/${e.issueDate}${e.anchor ? `#${e.anchor}` : ""}` },
          `→ in the ${formatDayMonthYear(e.issueDate)} issue`,
        )
      : null,
  );
}

function TimelineEntry({ e }: { e: ThreadEntry }): ReactNode {
  const when = h(When, { e });
  if (!e.facts.length)
    return h(
      "li",
      { className: "update quiet" },
      when,
      h(
        "h3",
        { className: "uhead" },
        e.headline || "No new developments — the thread carried forward without a fresh installment.",
      ),
    );
  return h(
    "li",
    { className: "update" },
    when,
    h("h3", { className: "uhead" }, e.headline),
    h("ul", { className: "facts" }, ...e.facts.map((f) => h("li", null, f))),
  );
}

export function threadPage(ctx: PageCtx, id: number, d: ThreadDetail): string {
  const [dot, statusLabel] = statusParts(d.status, d.entries.length);
  const [latest, ...earlier] = d.entries;
  const story = latest
    ? latest.facts.join(" ") || "No details were recorded for this update."
    : "This thread is being tracked; the first installment will appear here.";
  const since = d.entries.length ? formatDayMonthYear(d.entries.at(-1)!.day) : "";
  const n = d.entries.length;
  const count = `${n} update${n === 1 ? "" : "s"}`;
  const meta = since
    ? [count, h("span", { className: "divider", "aria-hidden": "true" }, "·"), `since ${since}`]
    : [count];
  const ledger = d.openQuestions.length
    ? h(
        "section",
        { className: "ledger", "aria-labelledby": "watch" },
        h("h2", { id: "watch", className: "ledger-label" }, "Still watching"),
        h("ul", { className: "qlist" }, ...d.openQuestions.map((q) => h("li", null, q))),
      )
    : null;
  return documentMarkup(
    h(
      Document,
      {
        ctx,
        title: d.label,
        description: story,
        pageCss: threadCss,
        chrome: subChrome(ctx.cfg, "", `/thread/${id}`, TAGLINE_ALL),
      },
      h(
        "header",
        { className: "mast" },
        h("p", { className: "brandline" }, h(Brand, { name: ctx.cfg.digestName })),
        h(
          "div",
          { className: "statusrow" },
          h("span", { className: `dot ${dot}`, "aria-hidden": "true" }),
          h("span", { className: `status${dot === "on" ? "" : " off"}` }, statusLabel),
          h("span", { className: "span" }, ...meta),
        ),
        h("h1", null, d.label),
        latest ? h(When, { e: latest, label: "Latest update" }) : null,
        h("p", { className: "sofar" }, story),
      ),
      h(
        "main",
        { id: "main", tabIndex: -1 },
        ledger,
        earlier.length
          ? h(
              "section",
              { "aria-labelledby": "tl" },
              h("h2", { id: "tl", className: "tl-label" }, "Earlier updates"),
              h("ol", { className: "timeline" }, ...earlier.map((e) => h(TimelineEntry, { e }))),
            )
          : null,
        h("p", { className: "backlink" }, h("a", { href: "/threads" }, "← All threads")),
      ),
    ),
  );
}

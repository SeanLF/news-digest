import { createElement as h, Fragment, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { IssueRowData, SiteData } from "./data.ts";
import { type Bucket, type CatalogueEntry, knownBucket } from "./sources.ts";
import { dataAttrs } from "./pages/chrome.ts";
import { formatDayMonth, formatMonthYear } from "./text.ts";

export const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 100;

export interface IssueRow extends Omit<IssueRowData, "sourceIds"> {
  sourceCount: number;
  biasL: number;
  biasC: number;
  biasR: number;
}
export interface ArchivePage {
  issues: IssueRow[];
  hasMore: boolean;
  nextBefore: string | null;
}

export function biasMap(cat: CatalogueEntry[]): Map<string, Bucket> {
  const m = new Map<string, Bucket>();
  for (const s of cat) {
    const b = knownBucket(s.bias);
    if (b) m.set(s.id, b);
  }
  return m;
}

function withBias(row: IssueRowData, bias: Map<string, Bucket>): IssueRow {
  const n = { l: 0, c: 0, r: 0 };
  for (const id of new Set(row.sourceIds)) {
    const b = bias.get(id);
    if (b) n[b]++;
  }
  const { sourceIds: _ids, ...rest } = row;
  return { ...rest, sourceCount: n.l + n.c + n.r, biasL: n.l, biasC: n.c, biasR: n.r };
}

export async function fetchArchive(
  data: SiteData,
  bias: Map<string, Bucket>,
  q: { before?: string | undefined; year?: number | undefined; limit: number },
): Promise<ArchivePage> {
  const limit = Math.min(Math.max(q.limit, 1), MAX_LIMIT);
  if (q.year !== undefined) {
    const rows = await data.archive({ year: q.year, limit });
    return { issues: rows.map((r) => withBias(r, bias)), hasMore: false, nextBefore: null };
  }
  const rows = await data.archive({ before: q.before, limit: limit + 1 });
  const hasMore = rows.length > limit;
  const issues = rows.slice(0, limit).map((r) => withBias(r, bias));
  return { issues, hasMore, nextBefore: hasMore ? (issues.at(-1)?.date ?? null) : null };
}

const round = (x: number): number => Math.sign(x) * Math.round(Math.abs(x));

function IssueItem({ row, isToday }: { row: IssueRow; isToday: boolean }): ReactNode {
  const total = row.biasL + row.biasC + row.biasR;
  let bias: ReactNode = null;
  let split: ReactNode = null;
  if (total > 0) {
    const lp = round((row.biasL / total) * 100);
    const cp = round((row.biasC / total) * 100);
    const rp = 100 - lp - cp;
    const sides = [
      [row.biasL, "left"],
      [row.biasC, "center"],
      [row.biasR, "right"],
    ] as const;
    split = h(
      "span",
      { className: "split" },
      sides
        .filter(([n]) => n > 0)
        .map(([n, side]) => `${n} ${side}`)
        .join(" · "),
    );
    bias = h(
      "span",
      {
        className: "bias",
        "aria-hidden": "true",
      },
      h("i", { className: "l", style: { width: `${lp}%` } }),
      h("i", { className: "c", style: { width: `${cp}%` } }),
      h("i", { className: "r", style: { width: `${rp}%` } }),
    );
  }
  return h(
    "li",
    {
      className: `issue${isToday ? " today" : ""}`,
      ...dataAttrs({ "data-year": row.date.slice(0, 4), "data-date": row.date }),
    },
    h(
      "a",
      { href: `/issues/${row.date}` },
      h(
        "span",
        { className: "idx" },
        h("span", { className: "no" }, row.issueNo),
        h("span", { className: "date" }, formatDayMonth(row.date)),
      ),
      h("span", { className: "main" }, h("span", { className: "sumline" }, row.preheader)),
      h("span", { className: "rt" }, bias, h("span", { className: "count" }, `${row.sourceCount} sources`)),
      split,
    ),
  );
}

export function IssueRows({ rows, today }: { rows: IssueRow[]; today: string | null }): ReactNode {
  return h(
    Fragment,
    null,
    ...rows.flatMap((r) => [
      r.isMonthStart ? h("li", { className: "month" }, formatMonthYear(r.date.slice(0, 7))) : null,
      h(IssueItem, { row: r, isToday: today === r.date }),
    ]),
  );
}

export function fragmentHtml(page: ArchivePage): string {
  return renderToStaticMarkup(
    h(
      Fragment,
      null,
      h(IssueRows, { rows: page.issues, today: null }),
      page.nextBefore
        ? h("li", {
            className: "more-sentinel",
            ...dataAttrs({ "data-next-before": page.nextBefore }),
            hidden: true,
            "aria-hidden": "true",
          })
        : null,
    ),
  );
}

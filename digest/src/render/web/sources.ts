import { createElement as h, type ReactNode } from "react";
import { sourcesAnchor, type Story } from "../common.ts";
import {
  countsLabel,
  groupReports,
  leaningGroups,
  leaningLabel,
  REPORT_BUCKET_WORD,
  reportRows,
  tally,
} from "../reports.ts";

type Row = ReturnType<typeof reportRows>[number];

function SourceRow({ row, withBacks }: { row: Row; withBacks: boolean }): ReactNode {
  const tag = row.carrier ? ` · ${leaningLabel(row.leaning)}` : row.wire ? " · wire" : "";
  const label = row.sameCopy ? h("a", { className: "out", href: row.articles[0]!.url }, row.name) : row.name;
  return h(
    "li",
    row.carrier ? { className: "carrier" } : null,
    h(
      "span",
      { className: "nm" },
      row.republished ? h("span", { className: "rp" }, "Republished by ") : null,
      label,
      tag ? h("span", { className: "via" }, tag) : null,
    ),
    withBacks && row.backs.length
      ? h(
          "span",
          { className: "bk" },
          h("span", { className: "vh" }, " — "),
          h("span", { className: "bk-k" }, "Backs: "),
          row.backs.join("; "),
        )
      : null,
    row.articles.length && !row.sameCopy
      ? h("ul", { className: "arts" }, ...row.articles.map((a) => h("li", null, h("a", { href: a.url }, a.title))))
      : null,
  );
}

interface SourcesBoxProps {
  story: Pick<Story, "sources" | "claims" | "headline">;
  slug: string;
}

export function SourcesBox({ story, slug }: SourcesBoxProps): ReactNode {
  const grouped = groupReports(story.sources);
  if (!grouped.reports.length) return null;
  const claims = story.claims ?? [];
  const counts = tally(grouped.reports);
  const withBacks = claims.length > 0;
  const split = counts.map(([b, n]) => `${n} ${REPORT_BUCKET_WORD[b]}`).join(" · ");
  const countsText = `${countsLabel(grouped)} · ${split}`;
  const ariaLabel = story.headline ? `Sources for ${story.headline}: ${countsText}` : `Sources: ${countsText}`;
  return h(
    "details",
    { className: "srcbox", id: sourcesAnchor(slug) },
    h(
      "summary",
      { className: "spread", "aria-label": ariaLabel },
      h(
        "span",
        { className: "biasbar", "aria-hidden": "true" },
        ...counts.map(([b, n]) => h("span", { className: `seg ${b}`, style: { flex: n } })),
      ),
      h(
        "span",
        { className: "spread-label" },
        h("span", { className: "n" }, countsLabel(grouped)),
        h("span", { className: "vh" }, " · "),
        h("span", { className: "split" }, split),
      ),
    ),
    h(
      "div",
      { className: "src-groups" },
      ...leaningGroups(reportRows(grouped.reports, claims)).map((g) =>
        h(
          "div",
          { className: `src-grp ${g.bucket}` },
          h("p", { className: "src-gh" }, leaningLabel(g.leaning)),
          h("ul", { className: "src-list" }, ...g.rows.map((row) => h(SourceRow, { row, withBacks }))),
        ),
      ),
    ),
  );
}

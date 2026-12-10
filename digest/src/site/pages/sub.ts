import { createElement as h, Fragment, type ReactNode } from "react";
import type { SearchHit } from "../data.ts";
import { type Metrics, type Stats } from "../stats.ts";
import { type SourceRow, bucket } from "../sources.ts";
import { formatDayMonthYear } from "../text.ts";
import { feedbackCss, notFoundCss, searchCss, sourcesCss, statsCss } from "./blobs.ts";
import { Brand, Document, type PageCtx, SubMasthead, dataAttrs, documentMarkup, subChrome } from "./chrome.ts";

const bold = { color: "var(--ink2)", fontWeight: 600 };

export function notFoundPage(ctx: PageCtx, heading: string, message: string): string {
  return documentMarkup(
    h(
      Document,
      {
        ctx,
        title: ctx.cfg.digestName,
        description: message,
        pageCss: notFoundCss,
        chrome: subChrome(ctx.cfg, "", "/", "Lost? Every issue is one tap from the archive."),
      },
      h(
        "main",
        { id: "main", className: "narrow", tabIndex: -1 },
        h("a", { className: "brandmark", href: "/" }, h(Brand, { name: ctx.cfg.digestName })),
        h("p", { className: "nf-code" }, "404"),
        h("h1", { className: "h1" }, heading),
        h("p", { className: "lede" }, message),
        h("p", { className: "body" }, "The link may be old, or the page may have moved. Here's the way back:"),
        h(
          "div",
          { className: "ways" },
          h("a", { className: "primary", href: "/" }, "← The archive"),
          h("a", { href: "/today" }, "Today's issue"),
          h("a", { href: "/search" }, "Search"),
        ),
      ),
    ),
  );
}

const FACTUALITY: Record<string, [number, string]> = {
  "very-high": [3, "Very high"],
  high: [2, "High"],
  "mostly-factual": [2, "Mostly factual"],
  mixed: [1, "Mixed"],
  low: [1, "Low"],
  "very-low": [0, "Very low"],
};

function FactualityMeter({ f }: { f: string }): ReactNode {
  const [on, label] = FACTUALITY[f] ?? [0, "Unrated"];
  return h(
    "span",
    { className: "fact" },
    h("span", { className: "meter" }, ...[1, 2, 3].map((i) => h("i", i <= on ? null : { className: "off" }))),
    h("span", { className: "fl" }, label),
  );
}

function SourceItem({ s }: { s: SourceRow }): ReactNode {
  return h(
    "li",
    null,
    h(
      "a",
      { className: "row", href: s.website },
      h(
        "span",
        null,
        h(
          "span",
          { className: "nm" },
          s.name,
          s.feedCount > 1 ? h("span", { className: "feeds" }, ` · ${s.feedCount} feeds`) : null,
        ),
        h("span", { className: "persp" }, s.perspective),
      ),
      h(FactualityMeter, { f: s.factuality }),
    ),
  );
}

function BiasSection({
  rows,
  keyName,
  anchor,
  label,
}: {
  rows: SourceRow[];
  keyName: string;
  anchor: string;
  label: string;
}): ReactNode {
  if (!rows.length) return null;
  return h(
    "section",
    { className: "sec", id: anchor },
    h(
      "div",
      { className: "sec-h" },
      h("span", { className: `dot ${keyName}`, "aria-hidden": "true" }),
      h("h2", null, label),
      h("span", { className: "ct" }, `${rows.length} outlets`),
    ),
    h("div", { className: "colhead" }, h("span", null, "Source"), h("span", { className: "r" }, "Factuality")),
    h("ul", { className: "srcs" }, ...rows.map((s) => h(SourceItem, { s }))),
  );
}

const lab = (n: number, anchor: string, label: string): ReactNode =>
  n > 0 ? h("a", { className: "on", href: `#${anchor}` }, label) : h("span", null, label);

export function sourcesPage(ctx: PageCtx, sources: SourceRow[]): string {
  const left = sources.filter((s) => bucket(s.bias) === "l");
  const centre = sources.filter((s) => bucket(s.bias) === "c");
  const right = sources.filter((s) => bucket(s.bias) === "r");
  const feeds = sources.reduce((n, s) => n + s.feedCount, 0);
  const spectrum = h(
    "div",
    { className: "spectrum" },
    h(
      "div",
      { className: "spec-counts", "aria-hidden": "true" },
      h("span"),
      h("span"),
      h("span", null, left.length),
      h("span", null, centre.length),
      h("span", null, right.length),
      h("span"),
      h("span"),
    ),
    h(
      "div",
      {
        className: "spec-bar2",
        role: "img",
        "aria-label": `Bias distribution: ${left.length} lean-left, ${centre.length} centre, ${right.length} lean-right outlets; none far-left or far-right`,
      },
      h("span", { className: "z e-l" }),
      h("span", { className: "z e-l" }),
      h("span", { className: "z on-l" }),
      h("span", { className: "z on-c" }),
      h("span", { className: "z on-r" }),
      h("span", { className: "z e-r" }),
      h("span", { className: "z e-r" }),
    ),
    h(
      "div",
      { className: "spec-labels" },
      h("span", null, "Far left"),
      h("span", null, "Left"),
      lab(left.length, "lean-left", "Lean left"),
      lab(centre.length, "centre", "Centre"),
      lab(right.length, "lean-right", "Lean right"),
      h("span", null, "Right"),
      h("span", null, "Far right"),
    ),
    h(
      "p",
      { className: "spec-cap" },
      h("b", { style: bold }, `${sources.length} outlets`),
      " across the spectrum — none at the far-left or far-right extremes.",
    ),
  );
  const method = h(
    "p",
    { className: "method" },
    "Bias and factual-reporting ratings come from ",
    h("a", { href: "https://mediabiasfactcheck.com" }, "Media Bias/Fact Check"),
    ", read per outlet rather than aggregated, so every rating here is traceable to one published assessment. Ratings describe the outlet, not the individual article. The digest draws from across the political spectrum to show how outlets cover the same story differently. Perspective notes each outlet's vantage point.",
  );
  return documentMarkup(
    h(
      Document,
      {
        ctx,
        title: ctx.cfg.digestName,
        description: "News sources by bias and factuality — the catalog behind the digest.",
        pageCss: sourcesCss,
        chrome: subChrome(
          ctx.cfg,
          "sources",
          "/sources",
          "Bias & factuality ratings via Media Bias/Fact Check; each row links to the outlet.",
        ),
      },
      h(SubMasthead, {
        name: ctx.cfg.digestName,
        title: "Sources",
        kicker: [["Bias & factuality"], ["rated by Media Bias/Fact Check"]],
        stat: [[h("b", null, sources.length), " outlets"], [h("b", null, feeds), " feeds"], ["across the spectrum"]],
      }),
      h(
        "main",
        { id: "main", tabIndex: -1 },
        method,
        spectrum,
        h(BiasSection, { rows: left, keyName: "l", anchor: "lean-left", label: "Lean left" }),
        h(BiasSection, { rows: centre, keyName: "c", anchor: "centre", label: "Centre" }),
        h(BiasSection, { rows: right, keyName: "r", anchor: "lean-right", label: "Lean right" }),
      ),
    ),
  );
}

const tierParts = (tier: string): [string, string] =>
  tier === "must_know" ? ["must", "Must Know"] : tier === "should_know" ? ["should", "Should Know"] : ["should", tier];

function ResultRow({ r }: { r: SearchHit }): ReactNode {
  const [cls, label] = tierParts(r.tier);
  const tier = h("span", { className: `r-tier ${cls}` }, label);
  const head = h("span", { className: "r-head" }, r.headline);
  return r.date
    ? h(
        "li",
        { className: "result" },
        h(
          "a",
          { href: `/issues/${r.date}` },
          h("span", { className: "r-date" }, formatDayMonthYear(r.date)),
          tier,
          head,
        ),
      )
    : h("li", { className: "result unlinked" }, tier, head);
}

export function searchPage(ctx: PageCtx, query: string | undefined, results: SearchHit[]): string {
  let body: ReactNode;
  if (query === undefined)
    body = h("p", { className: "note" }, "Search matches wording in every published headline. Enter a term above.");
  else if (!results.length)
    body = h(
      Fragment,
      null,
      h("p", { className: "rescount" }, `No results for “${query}”.`),
      h("p", { className: "note" }, "Search matches headline wording — try a broader or differently-worded term."),
    );
  else
    body = h(
      Fragment,
      null,
      h("p", { className: "rescount" }, h("b", null, results.length), ` results for “${query}”`),
      h("ol", { className: "results" }, ...results.map((r) => h(ResultRow, { r }))),
      h("p", { className: "note" }, "Results match headlines across every past issue; each opens that day's digest."),
    );
  return documentMarkup(
    h(
      Document,
      {
        ctx,
        title: ctx.cfg.digestName,
        description: "Search every published headline in the digest archive.",
        pageCss: searchCss,
        chrome: subChrome(
          ctx.cfg,
          "",
          "/search",
          "Search covers all published headlines. Full-text over each issue's stories.",
        ),
      },
      h(
        "header",
        { className: "masthead" },
        h("a", { className: "brandmark", href: "/" }, h(Brand, { name: ctx.cfg.digestName })),
        h("h1", { className: "h1" }, "Search the archive"),
        h(
          "form",
          { className: "searchform", role: "search", action: "/search", method: "get" },
          h("input", {
            className: "searchfield",
            type: "search",
            name: "q",
            defaultValue: query ?? "",
            placeholder: "Search past headlines…",
            "aria-label": "Search past headlines",
          }),
          h("button", { className: "searchbtn", type: "submit" }, "Search"),
        ),
      ),
      h("main", { id: "main", tabIndex: -1 }, body),
    ),
  );
}

const rag = (rate: number): [string, string] => (rate >= 95 ? ["ok", "✓"] : rate >= 80 ? ["warn", "▲"] : ["bad", "✕"]);
const STATUS: Record<string, [string, string]> = { ok: ["✓", "good"], warn: ["▲", "watch"], bad: ["✕", "poor"] };

function Tile({
  value,
  status,
  label,
  sub = "",
  trend = null,
}: {
  value: ReactNode;
  status: string;
  label: ReactNode;
  sub?: ReactNode;
  trend?: ReactNode;
}): ReactNode {
  const st = STATUS[status];
  return h(
    "span",
    { className: "st" },
    h(
      "span",
      { className: "v" },
      st ? h("span", { className: `ic ${status}`, role: "img", "aria-label": st[1] }, st[0]) : null,
      value,
    ),
    h("span", { className: "l" }, label),
    sub === "" ? null : h("span", { className: "s" }, sub),
    trend,
  );
}

const BIAS = [
  ["l", "Lean left"],
  ["c", "Centre"],
  ["r", "Lean right"],
] as const;
const LABEL_MIN_PCT = 10;

function SpectrumRow({ label, p, aria }: { label: string; p: [number, number, number]; aria: string }): ReactNode {
  const segs = BIAS.map(([k, n], i) => ({ k, n, v: p[i]! })).filter((s) => s.v > 0);
  return h(
    "div",
    { className: "balrow" },
    h("span", { className: "rl" }, label),
    h(
      "div",
      { className: "barwrap" },
      h(
        "div",
        { className: "sbar", role: "img", "aria-label": aria },
        ...segs.map((s) =>
          h("span", {
            className: `on-${s.k}`,
            style: { flexGrow: s.v },
            ...dataAttrs({ "data-tip": `${s.v}% · ${s.n}` }),
          }),
        ),
      ),
      h(
        "div",
        { className: "bkeys", "aria-hidden": "true" },
        ...segs.map((s) =>
          h("span", { className: "bkey", style: { flexGrow: s.v } }, s.v >= LABEL_MIN_PCT ? `${s.v}%` : ""),
        ),
      ),
    ),
  );
}

const fixed = (x: number, d: number): string => x.toFixed(d);

function ShareRow({
  label,
  count,
  sharePct,
  barPct,
}: {
  label: string;
  count: number;
  sharePct: number;
  barPct: number;
}): ReactNode {
  return h(
    "div",
    { className: "share" },
    h("span", { className: "sn" }, label),
    h(
      "span",
      {
        className: "bar",
        ...dataAttrs({ "data-tip": `${count.toLocaleString("en-CA")} picks · ${fixed(sharePct, 0)}%` }),
      },
      h("span", { className: "fill", style: { width: `${fixed(barPct, 0)}%` } }),
    ),
    h("span", { className: "pc" }, `${fixed(sharePct, 0)}%`),
  );
}

function sparkline(recent: Stats["recentRuns"]): ReactNode {
  const runs = recent.toReversed();
  const costs = runs.flatMap((r) => (r.apiCostUsd === null ? [] : [r.apiCostUsd]));
  if (costs.length < 2) return null;
  const [W, H, P] = [160, 32, 6];
  const [lo, hi] = [Math.min(...costs), Math.max(...costs)];
  const step = (W - 2 * P) / (runs.length - 1);
  const x = (i: number) => P + i * step;
  const y = (c: number) => (hi === lo ? H / 2 : P + ((hi - c) * (H - 2 * P)) / (hi - lo));
  let d = "";
  let pen = false;
  runs.forEach((r, i) => {
    if (r.apiCostUsd === null) pen = false;
    else {
      d += `${pen ? "L" : "M"}${fixed(x(i), 1)} ${fixed(y(r.apiCostUsd), 1)}`;
      pen = true;
    }
  });
  const lastI = runs.findLastIndex((r) => r.apiCostUsd !== null);
  const aria = `Cost per run over the last ${runs.length} runs: $${fixed(costs[0]!, 2)} oldest, $${fixed(costs.at(-1)!, 2)} latest, between $${fixed(lo, 2)} and $${fixed(hi, 2)}`;
  return h(
    "svg",
    { className: "spark", width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": aria },
    h("path", { d }),
    h("circle", { cx: fixed(x(lastI), 1), cy: fixed(y(runs[lastI]!.apiCostUsd!), 1), r: 4 }),
    ...runs.map((r, i) =>
      r.apiCostUsd === null
        ? null
        : h(
            "rect",
            { x: fixed(x(i) - step / 2, 1), y: 0, width: fixed(step, 1), height: H },
            h("title", null, `$${fixed(r.apiCostUsd, 2)} · ${r.runAt.slice(0, 10)}`),
          ),
    ),
  );
}

const aria = (w: string, p: [number, number, number]): string =>
  `${w} mix: ${p[0]}% lean-left, ${p[1]}% centre, ${p[2]}% lean-right`;

const SecHead = ({ title, count }: { title: string; count: string }): ReactNode =>
  h("div", { className: "sec-h" }, h("h2", null, title), h("span", { className: "ct" }, count));

function Balance({ m }: { m: Metrics }): ReactNode {
  const [verdict, cls] =
    m.jsd < 0.05 ? ["Tracks catalog", "ok"] : m.jsd < 0.15 ? ["Slight lean", "warn"] : ["Skews the shelf", "bad"];
  return h(
    "section",
    null,
    h(SecHead, { title: "Balance", count: "shipped vs catalog" }),
    h(
      "div",
      { className: "stats" },
      h(Tile, {
        value: verdict,
        status: cls,
        label: "Selection vs shelf",
        sub: [
          h(
            "span",
            { key: "j", title: "Jensen–Shannon divergence: distance from shipped mix to the catalog (0 = identical)" },
            "JSD",
          ),
          ` ${fixed(m.jsd, 2)} — curation isn't the skew`,
        ],
      }),
      h(Tile, {
        value: `${m.bucketsSourced} of 7`,
        status: "",
        label: "Spectrum buckets sourced",
        sub: "left and right fold into lean-*",
      }),
      h(Tile, {
        value: `${m.factualityHighPct}%`,
        status: m.factualityHighPct >= 90 ? "ok" : "warn",
        label: "Shipped ≥ high factuality",
        sub: "MBFC High or Very High",
      }),
    ),
    h(
      "div",
      { className: "bal" },
      h(SpectrumRow, { label: "Shipped", p: m.shippedPct, aria: aria("Shipped", m.shippedPct) }),
      h(SpectrumRow, { label: "Catalog", p: m.catalogPct, aria: aria("Catalog", m.catalogPct) }),
      h(
        "p",
        { className: "ballegend" },
        ...BIAS.map(([k, n]) => h("span", { className: `k k-${k}` }, h("span", { className: "sw" }), n)),
      ),
    ),
    h(
      "p",
      { className: "note" },
      "The two bars compare the shipped mix against the catalog it draws from — they track closely, so the digest is balanced ",
      h("em", null, "relative to its shelf"),
      ". Three buckets appear because left and right ",
      h("b", { style: bold }, "fold into lean-left and lean-right"),
      " here; the catalog does hold Left-rated outlets. What it holds none of is far-left or far-right, and that is a ",
      h("b", { style: bold }, "curation choice, not a quality law"),
      " — plenty of strongly-slanted outlets report accurately.",
    ),
  );
}

function Concentration({ m, never, days }: { m: Metrics; never: string[]; days: number }): ReactNode {
  const [hhiCls, hhiDesc] =
    m.hhi < 0.15 ? ["ok", "low — well spread"] : m.hhi < 0.25 ? ["warn", "moderate"] : ["bad", "concentrated"];
  const top = m.topSources[0];
  return h(
    "section",
    null,
    h(SecHead, { title: "Concentration & coverage", count: `${m.totalShipped} source picks · ${days} days` }),
    h(
      "div",
      { className: "stats" },
      h(Tile, {
        value: [
          `${m.sourcesUsed}`,
          h("span", { key: "c", style: { color: "var(--muted)", fontSize: "18px" } }, ` / ${m.catalogTotal}`),
        ],
        status: "",
        label: "Sources used",
        sub: `${m.coveragePct}% catalog coverage`,
      }),
      h(Tile, {
        value: fixed(m.hhi, 2),
        status: hhiCls,
        label: [
          "Concentration ",
          h(
            "span",
            { key: "h", title: "Herfindahl–Hirschman Index: how concentrated sourcing is; low = well spread" },
            "(HHI)",
          ),
        ],
        sub: `${hhiDesc} · eff. ${fixed(m.effectiveN, 0)} sources`,
      }),
      h(Tile, {
        value: top ? `${fixed(top.sharePct, 0)}%` : "—",
        status: "",
        label: "Top source share",
        sub: top ? top.name : "",
      }),
    ),
    h(
      "div",
      { className: "shares" },
      ...m.topSources.map((s) =>
        h(ShareRow, { label: s.name, count: s.count, sharePct: s.sharePct, barPct: s.barPct }),
      ),
    ),
    never.length
      ? h(
          "p",
          { className: "drill" },
          `Never used in ${days} days (${never.length}): `,
          ...never.flatMap((s, i) => [i ? ", " : null, h("code", null, s)]),
          ".",
        )
      : null,
  );
}

function Health({ s, names }: { s: Stats; names: Map<string, string> }): ReactNode {
  const n = { ok: 0, warn: 0, bad: 0 };
  const rows = s.health
    .toSorted((a, b) => a.ratePct - b.ratePct)
    .map((row) => {
      const [cls, ic] = rag(row.ratePct);
      n[cls as keyof typeof n]++;
      return h(
        "tr",
        null,
        h("td", { className: "src" }, names.get(row.sourceId) ?? row.sourceId),
        h("td", { className: "n" }, row.total),
        h(
          "td",
          { className: "rate-cell" },
          h(
            "span",
            { className: `rate ${cls}` },
            h("span", { className: "ic", role: "img", "aria-label": STATUS[cls]![1] }, ic),
            `${fixed(row.ratePct, 0)}%`,
          ),
        ),
      );
    });
  return h(
    "section",
    null,
    h(SecHead, { title: "Source health", count: `${n.ok} healthy · ${n.warn} degraded · ${n.bad} down` }),
    h(
      "div",
      { className: "tbl-wrap" },
      h(
        "table",
        null,
        h(
          "thead",
          null,
          h(
            "tr",
            null,
            h("th", { scope: "col" }, "Source"),
            h("th", { scope: "col", className: "n" }, "Fetches"),
            h("th", { scope: "col", className: "n" }, "Success"),
          ),
        ),
        h(
          "tbody",
          null,
          ...(rows.length
            ? rows
            : [h("tr", null, h("td", { className: "src", colSpan: 3 }, "No fetch records in this window."))]),
        ),
      ),
    ),
  );
}

function Cost({ s }: { s: Stats }): ReactNode {
  const c = s.cost;
  const perRun = c.runs > 0 ? c.costTotal / c.runs : 0;
  const perSub = c.recipientsLatest > 0 ? perRun / c.recipientsLatest : 0;
  const perStory = c.shippedTotal > 0 ? c.costTotal / c.shippedTotal : 0;
  const perArticle = c.keptTotal > 0 ? c.costTotal / c.keptTotal : 0;
  const spark = sparkline(s.recentRuns);
  const rows = s.recentRuns.map((r) =>
    h(
      "tr",
      null,
      h("td", { className: "time" }, r.runAt.slice(0, 16)),
      h("td", { className: "n" }, r.articlesKept),
      h("td", { className: "n" }, r.recipients),
      h("td", { className: "n" }, r.apiCostUsd === null ? "—" : `$${fixed(r.apiCostUsd, 2)}`),
    ),
  );
  return h(
    "section",
    null,
    h(SecHead, { title: "Cost & reach", count: "per run" }),
    h(
      "div",
      { className: "stats" },
      h(Tile, {
        value: `$${fixed(perRun, 2)}`,
        status: "",
        label: "Cost / run",
        sub: `API list-price equiv.${spark ? ` · trend of last ${s.recentRuns.length} runs` : ""}`,
        trend: spark,
      }),
      h(Tile, {
        value: `$${fixed(perSub, 3)}`,
        status: "",
        label: "Cost / subscriber",
        sub: `${c.recipientsLatest} recipients`,
      }),
      h(Tile, {
        value: `$${fixed(perStory, 3)}`,
        status: "",
        label: "Cost / shipped story",
        sub: `${c.shippedTotal} stories readers saw`,
      }),
      h(Tile, {
        value: `$${fixed(perArticle, 4)}`,
        status: "",
        label: "Cost / article ingested",
        sub: `${c.keptTotal} read by curation`,
      }),
    ),
    h(
      "div",
      { className: "tbl-wrap" },
      h(
        "table",
        null,
        h(
          "thead",
          null,
          h(
            "tr",
            null,
            h("th", { scope: "col" }, "Filed (UTC)"),
            h("th", { scope: "col", className: "n" }, "Kept"),
            h("th", { scope: "col", className: "n" }, "Recipients"),
            h("th", { scope: "col", className: "n" }, "Cost"),
          ),
        ),
        h(
          "tbody",
          null,
          ...(rows.length
            ? rows
            : [h("tr", null, h("td", { className: "time", colSpan: 4 }, "No completed runs in this window."))]),
        ),
      ),
    ),
  );
}

function Geographic({ m }: { m: Metrics }): ReactNode {
  if (!m.regions.length) return null;
  const total = m.regions.reduce((a, [, c]) => a + c, 0);
  const top = Math.max(m.regions[0]?.[1] ?? 1, 1);
  const topPct = total > 0 ? Math.round(((m.regions[0]?.[1] ?? 0) / total) * 100) : 0;
  return h(
    "section",
    null,
    h(SecHead, { title: "Geographic origin", count: "source vantage, not story location" }),
    h(
      "div",
      { className: "stats" },
      h(Tile, {
        value: fixed(m.geoEffective, 1),
        status: "",
        label: "Effective regions",
        sub: `of ${m.regions.length} · geo-HHI ${fixed(m.geoHhi, 2)}`,
      }),
      h(Tile, { value: m.regions[0]?.[0] ?? "", status: "", label: "Top region", sub: `${topPct}% of stories` }),
    ),
    h(
      "div",
      { className: "shares" },
      ...m.regions.map(([n, c]) =>
        h(ShareRow, { label: n, count: c, sharePct: total > 0 ? (c / total) * 100 : 0, barPct: (c / top) * 100 }),
      ),
    ),
    h(
      "p",
      { className: "note" },
      "Region reflects each ",
      h("em", null, "source's"),
      " vantage point, not where the story happened. The catalog skews Western — true story-geography would need per-story geo-tagging.",
    ),
  );
}

export function statsPage(ctx: PageCtx, days: number, s: Stats, m: Metrics, names: Map<string, string>): string {
  const opt = (d: number, label: string) => h("a", { href: `?days=${d}`, "aria-current": d === days }, label);
  return documentMarkup(
    h(
      Document,
      {
        ctx,
        title: ctx.cfg.digestName,
        description: "How the digest is performing: balance, source health, cost, and coverage.",
        pageCss: statsCss,
        chrome: subChrome(
          ctx.cfg,
          "stats",
          "/stats",
          "Balance = shipped source-bias mix vs. the catalog. Cost is API list-price equiv., not billed spend.",
        ),
      },
      h(SubMasthead, {
        name: ctx.cfg.digestName,
        title: "Stats",
        kicker: [["Editorial health"], [`last ${days} days`]],
        stat: [
          [h("b", null, s.cost.runs), " runs"],
          [h("b", null, s.cost.recipientsLatest), " subscribers"],
          [h("b", null, `$${fixed(s.cost.costTotal, 2)}`), " API-equiv."],
        ],
      }),
      h(
        "main",
        { id: "main", tabIndex: -1 },
        h(
          "div",
          { className: "toolbar" },
          h(
            "div",
            { className: "seg", role: "group", "aria-label": "Reporting period" },
            opt(7, "7 days"),
            opt(30, "30 days"),
            opt(90, "90 days"),
          ),
        ),
        h(Balance, { m }),
        h(Geographic, { m }),
        h(Concentration, { m, never: s.neverSelected, days }),
        h(Health, { s, names }),
        h(Cost, { s }),
      ),
    ),
  );
}

const HELPS = [
  "A story that felt one-sided, or a source you'd trust more.",
  "Something important the digest missed entirely.",
  "Whether the length and cadence work for your mornings.",
  "Anything that made you want to unsubscribe — those are the most valuable of all.",
];

export function feedbackPage(ctx: PageCtx): string {
  return documentMarkup(
    h(
      Document,
      {
        ctx,
        title: ctx.cfg.digestName,
        description: "Tell me what you think — feedback goes straight to a human inbox.",
        pageCss: feedbackCss,
        chrome: subChrome(ctx.cfg, "", "/feedback", "No form, no tracking — feedback goes straight to a human inbox."),
      },
      h(
        "main",
        { id: "main", className: "narrow", tabIndex: -1 },
        h("a", { className: "brandmark", href: "/" }, h(Brand, { name: ctx.cfg.digestName })),
        h("h1", { className: "h1" }, "Tell me what you ", h("em", null, "think")),
        h(
          "p",
          { className: "lede" },
          "This digest is a work in progress, and the best version of it is shaped by the people who read it every morning.",
        ),
        h(
          "p",
          { className: "body" },
          "Reply to any issue in your inbox, or send a note directly — a real person reads every one, and it genuinely steers what gets built next.",
        ),
        h(
          "div",
          { className: "cta" },
          ctx.cfg.contactEmail
            ? h(
                "a",
                { className: "btn primary", href: `mailto:${ctx.cfg.contactEmail}?subject=Digest%20feedback` },
                "✉ Email your feedback",
              )
            : null,
          h("span", { className: "alt" }, "or just ", h("a", { href: "/today" }, "reply to today's issue →")),
        ),
        h(
          "div",
          { className: "helps" },
          h("h2", null, "Especially useful to hear"),
          h("ul", null, ...HELPS.map((t) => h("li", null, t))),
        ),
      ),
    ),
  );
}

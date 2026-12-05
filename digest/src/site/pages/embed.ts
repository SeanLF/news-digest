import { decodeHTML } from "entities";
import { createElement as h, type ReactNode } from "react";
import { fontFace } from "../assets.ts";
import { baseUrl } from "../config.ts";
import type { IssueRowData } from "../data.ts";
import type { Lead, Leaning, StoredIssue } from "../embed.ts";
import { Brand, type PageCtx, documentMarkup, inlineStyle, raw } from "./chrome.ts";

const EMBED_CSS = `html{font-size:clamp(14px,2.35vw,32px)}
html,body{height:100%;overflow:hidden}
body{margin:0;background:var(--bg);color:var(--ink);font-family:var(--serif);font-size:1rem;line-height:1.5}
.e{padding:1.25rem 1.5rem}
.e article{max-width:none}
.e-mast{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;gap:.25rem .75rem;border-bottom:1px solid var(--ink);padding-bottom:.625rem;margin-bottom:1rem}
.e-mast .brand{font-size:1.375rem;margin:0}
.e-issue{font-family:var(--mono);font-size:.75rem;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);margin:0;white-space:nowrap}
.e .section{gap:.75rem;margin-bottom:.875rem}
.e .section .num,.e .section .name,.e .eyebrow,.e .lbl{font-size:.75rem}
.e .head{font-size:1.375rem;margin-bottom:.5rem}
.e .head a{color:inherit;text-decoration:none}
.e .head a:hover{text-decoration:underline}
.e .why,.e .varies{margin:.75rem 0}
.e .why{padding-left:1rem}
.e .varies p{margin:.375rem 0}
.dot{display:inline-block;width:.5rem;height:.5rem;border-radius:50%;margin-right:.375rem;vertical-align:.06em;background:var(--bias-c)}
.dot.l{background:var(--bias-l)}.dot.r{background:var(--bias-r)}.dot.u{background:transparent;box-shadow:inset 0 0 0 1.5px var(--bias-c)}
.e-spread{display:flex;flex-wrap:wrap;align-items:center;gap:.375rem .625rem;font-family:var(--mono);font-size:.75rem;color:var(--muted);margin:.75rem 0 0}
.e-spread .biasbar{width:7.5rem;height:.25rem}`;

const LEANING_WORD: Record<Leaning, string> = { l: "left", c: "center", r: "right", u: "unrated" };

function EmbedDocument({
  ctx,
  title,
  canonical,
  styles,
  children,
}: {
  ctx: PageCtx;
  title: string;
  canonical: string;
  styles: string[];
  children?: ReactNode;
}): ReactNode {
  return h(
    "html",
    { lang: "en" },
    h(
      "head",
      null,
      h("meta", { charSet: "utf-8" }),
      h("meta", { name: "viewport", content: "width=device-width, initial-scale=1" }),
      h("meta", { name: "robots", content: "noindex" }),
      h("title", null, title),
      h("link", { rel: "canonical", href: canonical }),
      ...[fontFace(ctx.assets.fontUrl), ...styles, EMBED_CSS].map(inlineStyle),
    ),
    h("body", null, h("div", { className: "e" }, children)),
  );
}

function EmbedStory({
  lead,
  issueUrl,
  base,
  leaning,
}: {
  lead: Lead;
  issueUrl: string;
  base: string;
  leaning: (outlet: string) => Leaning;
}): ReactNode {
  const t = lead.thread;
  const label = [h("span", { key: "l", className: "loc" }, "Ongoing"), ` · day ${t?.day}`];
  const varies = lead.varies.slice(0, 3);
  return h(
    "article",
    { className: "first" },
    h(
      "h3",
      { className: "head" },
      h("a", { href: `${issueUrl}#${lead.slug}`, target: "_top" }, decodeHTML(lead.headline)),
    ),
    t && t.day >= 2
      ? h(
          "p",
          { className: "eyebrow" },
          t.id === null ? label : h("a", { href: `${base}/thread/${t.id}`, target: "_top" }, ...label, " ↗"),
        )
      : null,
    lead.why
      ? h(
          "div",
          { className: "why" },
          h("span", { className: "lbl" }, "Why it matters"),
          h("p", null, decodeHTML(lead.why)),
        )
      : null,
    varies.length
      ? h(
          "div",
          { className: "varies" },
          h("span", { className: "lbl" }, "How reporting varies"),
          ...varies.map((v) => {
            const l = leaning(v.outlet);
            return h(
              "p",
              null,
              h("span", { className: `dot ${l}`, "aria-hidden": "true" }),
              h("b", null, decodeHTML(v.outlet), h("span", { className: "vh" }, ` (${LEANING_WORD[l]})`), ":"),
              ` ${decodeHTML(v.angle)}`,
            );
          }),
        )
      : null,
    lead.segments.length
      ? h(
          "p",
          { className: "e-spread" },
          h(
            "span",
            { className: "biasbar", "aria-hidden": "true" },
            ...lead.segments.map((s) => h("span", { className: `seg ${s.leaning}`, style: { flex: s.n } })),
          ),
          h("span", null, decodeHTML([lead.counts, lead.split].filter(Boolean).join(" · "))),
        )
      : null,
  );
}

export function embedLeadPage(
  ctx: PageCtx,
  row: IssueRowData,
  issue: StoredIssue & { lead: Lead },
  leaning: (outlet: string) => Leaning,
): string {
  const base = baseUrl(ctx.cfg);
  const issueUrl = `${base}/issues/${row.date}`;
  const stories = row.must + row.should;
  return documentMarkup(
    h(
      EmbedDocument,
      {
        ctx,
        title: `${decodeHTML(issue.lead.headline)} — ${ctx.cfg.digestName}`,
        canonical: issueUrl,
        styles: issue.styles,
      },
      h(
        "header",
        { className: "e-mast" },
        issue.brand === undefined
          ? h("p", { className: "brand" }, h(Brand, { name: ctx.cfg.digestName }))
          : h("p", { className: "brand", ...raw(issue.brand) }),
        h("p", { className: "e-issue" }, `Issue ${row.issueNo} · ${stories} ${stories === 1 ? "story" : "stories"}`),
      ),
      h(
        "div",
        { className: "section" },
        h("span", { className: "num", "aria-hidden": "true" }, "01"),
        h("h2", { className: "name" }, "Must Know"),
        h("span", { className: "rule", "aria-hidden": "true" }),
      ),
      h(EmbedStory, { lead: issue.lead, issueUrl, base, leaning }),
    ),
  );
}

export function embedEmptyPage(ctx: PageCtx, tokensCss: string): string {
  const base = baseUrl(ctx.cfg);
  return documentMarkup(
    h(
      EmbedDocument,
      { ctx, title: ctx.cfg.digestName, canonical: `${base}/`, styles: [tokensCss] },
      h("header", { className: "e-mast" }, h("p", { className: "brand" }, h(Brand, { name: ctx.cfg.digestName }))),
      h("p", null, "No issue yet. ", h("a", { href: `${base}/`, target: "_top" }, "The archive")),
    ),
  );
}

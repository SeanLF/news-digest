import { createElement as h, type CSSProperties, type ReactNode } from "react";
import { Body, Column, Container, Head, Hr, Html, Link, Preview, Row, Section, Text, render } from "react-email";
import {
  dates,
  lightTokens,
  readingTime,
  slugger,
  storyCounts,
  type Bucket,
  type RenderInput,
  type Story,
  type ThreadContext,
} from "./common.ts";
import { countsLabel, groupReports } from "./reports.ts";

const SERIF = "Georgia, 'Times New Roman', serif";
const SANS = "Arial, Helvetica, sans-serif";
const MONO = "'Courier New', monospace";
const SIDE = "28px";
const MEDIA =
  "@media only screen and (min-width:480px){.re-col-per-100{max-width:100%}.re-col-per-60{width:60%!important;max-width:60%}.re-col-per-40{width:40%!important;max-width:40%}}";
const MEDIA_MOZ =
  ".moz-text-html .re-col-per-100{max-width:100%}.moz-text-html .re-col-per-60{width:60%!important;max-width:60%}.moz-text-html .re-col-per-40{width:40%!important;max-width:40%}";
const NB = "\u00a0";
const MONO_UP: CSSProperties = { letterSpacing: "1px", textTransform: "uppercase" };
const span = (style: CSSProperties, ...c: ReactNode[]) => h("span", { style }, ...c);

interface Palette {
  bg: string;
  ink: string;
  ink2: string;
  muted: string;
  hair: string;
  accent: string;
  accentInk: string;
  bias: Record<Bucket, string>;
}
function palette(tokensCss: string): Palette {
  const t = lightTokens(tokensCss);
  const need = (k: string) => {
    const v = t[k];
    if (v === undefined) throw new Error(`design token --${k} missing from tokens.css`);
    return v;
  };
  return {
    bg: need("bg"),
    ink: need("ink"),
    ink2: need("ink2"),
    muted: need("muted"),
    hair: need("hair"),
    accent: need("accent"),
    accentInk: need("accent-ink"),
    bias: { l: need("bias-l"), c: need("bias-c"), r: need("bias-r") },
  };
}

interface TxtOpts {
  size?: number;
  color?: string;
  font?: string;
  lh?: string;
  weight?: string;
  align?: "left" | "right" | "center";
  padding?: string;
  extra?: CSSProperties;
}

const bodyOf = (a: Story) => {
  const delta = (a.thread?.delta ?? "").trim();
  return delta ? delta : (a.summary ?? "");
};

const link = (url: string, color: string, ...children: ReactNode[]) =>
  h(Link, { href: url, target: undefined, style: { color, textDecoration: "none" } }, ...children);
const spacer = (height: string) => h("div", { style: { height, lineHeight: height } });
const divider = (width: string, color: string) =>
  h(Hr, { style: { border: "none", borderTop: `${width} solid ${color}`, margin: 0, width: "100%" } });

function parts(p: Palette) {
  const txt = (
    { size = 18, color = p.ink2, font = SERIF, lh = "1.6", weight, align = "left", padding = "0", extra }: TxtOpts,
    ...children: ReactNode[]
  ) =>
    h(
      Text,
      {
        style: {
          margin: 0,
          fontFamily: font,
          fontSize: `${size}px`,
          color,
          lineHeight: lh,
          textAlign: align,
          padding,
          ...(weight ? { fontWeight: weight } : {}),
          ...extra,
        },
      },
      ...children,
    );
  const alink = (url: string, ...children: ReactNode[]) =>
    h("a", { href: url, style: { color: p.accentInk } }, ...children);
  const block = (inner: ReactNode[], { padding = `0 ${SIDE}`, borderLeft = false } = {}) =>
    h(
      Section,
      null,
      h(
        Row,
        null,
        h(
          Column,
          { style: { padding } },
          ...(borderLeft
            ? [
                h(
                  Section,
                  null,
                  h(
                    Row,
                    null,
                    h(Column, { style: { padding: "0 0 0 16px", borderLeft: `2px solid ${p.accent}` } }, ...inner),
                  ),
                ),
              ]
            : inner),
        ),
      ),
    );
  const eyebrow = (label: string) =>
    txt({ size: 12, color: p.accentInk, font: MONO, weight: "600", padding: "0 0 4px", extra: MONO_UP }, label);
  const sectionHeader = (num: string, name: string, gap: boolean) =>
    block(
      [
        h(
          Row,
          null,
          h(
            Column,
            { style: { width: "150px", whiteSpace: "nowrap", verticalAlign: "middle" } },
            span(
              { fontFamily: MONO, fontSize: "12px", fontWeight: 600, color: p.accentInk, letterSpacing: ".08em" },
              num,
            ),
            span(
              {
                fontFamily: SANS,
                fontSize: "12px",
                fontWeight: 700,
                letterSpacing: ".14em",
                textTransform: "uppercase",
                color: p.ink,
              },
              `${NB}${NB}${name.replaceAll(" ", NB)}`,
            ),
          ),
          h(
            Column,
            { style: { verticalAlign: "middle" } },
            h("div", { style: { height: "1px", lineHeight: "1px", fontSize: 0, background: p.ink } }, NB),
          ),
        ),
      ],
      { padding: `${gap ? "48px" : "16px"} ${SIDE} 0` },
    );
  const separator = (brief: boolean) => {
    const [top, bot] = brief ? ["16px", "16px"] : ["32px", "24px"];
    return block([spacer(top), divider("1px", p.hair), spacer(bot)]);
  };
  const sources = (a: Story, slug: string, homepage: string) => {
    const g = groupReports(a.sources);
    if (!g.reports.length) return null;
    const href = homepage ? `${homepage}#${slug}` : `#${slug}`;
    return block(
      [
        txt(
          { size: 12, color: p.muted, font: MONO, extra: MONO_UP },
          span({ color: p.ink2 }, countsLabel(g)),
          " ",
          span({ color: p.hair }, "|"),
          " ",
          h(
            "a",
            {
              href,
              style: {
                fontFamily: SANS,
                fontSize: "12px",
                textTransform: "none",
                letterSpacing: 0,
                color: p.accentInk,
              },
            },
            "Sources and coverage →",
          ),
        ),
      ],
      { padding: `16px ${SIDE} 0` },
    );
  };
  const threadEyebrow = (thread: ThreadContext, pad = "0 0 12px") => {
    const day = thread.day ?? 0;
    if (day < 2) return null;
    const url = thread.url;
    const label = [span({ color: p.accentInk, fontWeight: 600 }, "Ongoing"), ` · day ${day}`];
    const inner =
      typeof url === "string" && (url.startsWith("https://") || url.startsWith("http://"))
        ? h(
            "a",
            {
              href: url,
              "aria-label": `Ongoing · day ${day} ↗ how this story developed`,
              style: { color: p.muted, textDecoration: "none" },
            },
            ...label,
            " ↗",
          )
        : label;
    return txt({ size: 12, color: p.muted, font: MONO, padding: pad, extra: MONO_UP }, ...[inner].flat());
  };
  const story = (a: Story, slug: string, homepage: string) => {
    const why = (a.why_it_matters ?? "").trim();
    return [
      block(
        [
          txt({ size: 25, color: p.ink, lh: "1.24", weight: "600", padding: "0 0 12px" }, a.headline ?? ""),
          threadEyebrow(a.thread ?? {}),
          txt({ color: p.ink }, bodyOf(a)),
        ],
        { padding: `24px ${SIDE} 0` },
      ),
      why ? block([eyebrow("Why it matters"), txt({}, why)], { padding: `16px ${SIDE} 0`, borderLeft: true }) : null,
      sources(a, slug, homepage),
    ];
  };
  const brief = (a: Story, slug: string, homepage: string, first: boolean) => [
    block(
      [
        txt({ size: 20, color: p.ink, lh: "1.3", weight: "600", padding: "0 0 4px" }, a.headline ?? ""),
        threadEyebrow(a.thread ?? {}, "0 0 4px"),
        txt({}, bodyOf(a)),
      ],
      { padding: first ? `20px ${SIDE} 0` : `0 ${SIDE}` },
    ),
    sources(a, slug, homepage),
  ];
  return { txt, alink, block, sectionHeader, separator, story, brief };
}

export const UNSUBSCRIBE_PLACEHOLDER = "{{{RESEND_UNSUBSCRIBE_URL}}}";
export const AI_DISCLOSURE_LABEL = "AI-WRITTEN";

export async function renderEmail(
  { selections, now, issueNo, env, assets }: RenderInput,
  unsubscribeUrl = UNSUBSCRIBE_PLACEHOLDER,
): Promise<string> {
  const p = palette(assets.tokens);
  const { txt, alink, block, sectionHeader, separator, story, brief } = parts(p);
  const d = dates(now);
  const homepage = env.digestDomain ? `https://${env.digestDomain}/issues/${d.iso}` : "";
  const archive = env.archiveUrl;
  const { authorName, authorUrl } = env;
  const slug = slugger();
  const whole = (s: string) => span({ whiteSpace: "nowrap" }, s);

  const body: ReactNode[] = [];
  if (homepage)
    body.push(
      block(
        [
          txt(
            { size: 12, color: p.muted, font: MONO, align: "center", extra: MONO_UP },
            link(homepage, p.muted, "View in browser"),
            " ",
            span({ color: p.hair }, "·"),
            " ",
            link(`${homepage}/translate`, p.muted, h("span", null, "文A"), " Translate"),
          ),
        ],
        { padding: `24px ${SIDE} 0` },
      ),
    );
  body.push(
    block(
      [
        h(
          Row,
          null,
          h(
            Column,
            {
              className: "re-col-per-60",
              style: {
                fontSize: 0,
                textAlign: "left",
                display: "inline-block",
                width: "100%",
                verticalAlign: "bottom",
              },
            },
            txt(
              { size: 27, color: p.ink, weight: "600", lh: "1" },
              "Sean's Daily ",
              span({ color: p.accentInk }, "Digest"),
            ),
          ),
          h(
            Column,
            {
              className: "re-col-per-40",
              style: {
                fontSize: 0,
                textAlign: "left",
                display: "inline-block",
                width: "100%",
                verticalAlign: "bottom",
              },
            },
            txt(
              { size: 12, color: p.muted, font: MONO, align: "right", lh: "1.55", extra: MONO_UP },
              ...(issueNo === null ? [] : [`No. ${issueNo}`, h("br")]),
              `Filed ${d.filed}`,
            ),
          ),
        ),
      ],
      { padding: `20px ${SIDE} 0` },
    ),
  );
  body.push(
    block([
      txt(
        { size: 12, color: p.muted, font: MONO, padding: "6px 0 12px", extra: MONO_UP },
        span({ color: p.accent }, "■"),
        " ",
        whole(d.long),
        ` ${NB}/${NB} `,
        whole(readingTime(selections)),
        ` ${NB}/${NB} `,
        whole(storyCounts(selections)),
      ),
    ]),
  );
  body.push(block([divider("2px", p.ink)]));
  body.push(
    block(
      [
        txt(
          { size: 12, font: SANS },
          span(
            { fontFamily: MONO, color: p.accentInk, fontWeight: 600, fontSize: "12px", letterSpacing: "1px" },
            AI_DISCLOSURE_LABEL,
          ),
          `${NB}${NB}Written by Claude, an assistant that can make mistakes - verify anything important against the linked sources. Political leanings from `,
          alink(`${archive}/sources`, "independent media assessors"),
          ".",
        ),
      ],
      { padding: `12px ${SIDE}` },
    ),
  );
  for (const [label, num, key, isBrief] of [
    ["Must Know", "01", "must_know", false],
    ["Should Know", "02", "should_know", true],
  ] as const) {
    const items = selections[key];
    if (!items.length) continue;
    body.push(sectionHeader(num, label, key === "should_know"));
    items.forEach((a, i) => {
      const s = slug(a.headline ?? "");
      if (i > 0) body.push(separator(isBrief));
      body.push(...(isBrief ? brief(a, s, homepage, i === 0) : story(a, s, homepage)));
    });
  }
  const notCovered = (selections.not_covered_blurb ?? "").trim();
  const navItems: ReactNode[] = [alink(archive, "Past digests"), " · ", alink(`${archive}/sources`, "Sources")];
  if (authorUrl) navItems.push(" · ", alink(`${authorUrl.replace(/\/+$/, "")}/privacy`, "Privacy"));
  navItems.push(" · ", alink(unsubscribeUrl, "Unsubscribe"));
  const small = (size: number, ...c: ReactNode[]) =>
    txt({ size, color: p.muted, font: SANS, padding: "8px 0 0" }, ...c);
  body.push(
    block([
      spacer("48px"),
      divider("1px", p.hair),
      spacer("16px"),
      txt({ size: 12, color: p.muted, font: SANS, lh: "1.7" }, ...navItems),
      small(12, "Reply to this email with feedback."),
      notCovered ? small(13, `Not covered today: ${notCovered}`) : null,
      authorName && authorUrl ? small(13, "Made by ", alink(authorUrl, authorName)) : null,
      small(13, d.generated),
    ]),
  );

  const tree = h(
    Html,
    { lang: "und", dir: "auto" },
    h(
      Head,
      null,
      h("meta", { name: "viewport", content: "width=device-width,initial-scale=1,user-scalable=yes" }),
      h("title", null, `${env.digestName || "News Digest"} – ${d.long}`),
      h("style", null, MEDIA),
      h("style", { media: "screen and (min-width:480px)" }, MEDIA_MOZ),
      h("style", null, "body{margin:0;padding:0;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%}"),
    ),
    h(Preview, { useTitleTag: false, children: selections.preheader ?? "" }),
    h(
      Body,
      { lang: "und", dir: "auto", style: { margin: 0, padding: 0, background: p.bg, fontFamily: SERIF } },
      h(Container, { style: { width: "100%", maxWidth: "660px", margin: "0 auto" } }, ...body),
    ),
  );
  const html = (await render(tree)).replaceAll("&#x27;", "&#39;");
  if (!html.trim()) throw new Error("render_email produced empty HTML; refusing to send");
  return html;
}

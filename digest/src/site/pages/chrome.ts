import { createElement as h, Fragment, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Assets } from "../assets.ts";
import { fontFace } from "../assets.ts";
import { type SiteConfig, baseUrl, ogImageUrl, privacyUrl, subscriptionsEnabled } from "../config.ts";
import { chromeCss, toggleJs } from "./blobs.ts";

export interface PageCtx {
  cfg: SiteConfig;
  assets: Assets;
}

export const NO_FLASH_JS =
  "(function(){try{var t=localStorage.getItem('theme');if(t==='light'||t==='dark')document.documentElement.setAttribute('data-theme',t);}catch(e){}})();";

const FAVICON_HREF =
  "data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 16 16%22%3E%3Crect width=%2216%22 height=%2216%22 rx=%222%22 fill=%22%23b1352a%22/%3E%3C/svg%3E";

export const raw = (html: string) => ({ dangerouslySetInnerHTML: { __html: html } });
export const dataAttrs = (attrs: Record<string, string | number>): Record<string, string | number> => attrs;
export const markup = (node: ReactNode): string => renderToStaticMarkup(node);
export const documentMarkup = (node: ReactNode): string => `<!DOCTYPE html>${markup(node)}`;
export const inlineScript = (body: string): ReactNode => h("script", raw(body));
export const inlineStyle = (body: string): ReactNode => h("style", raw(body));

export type NavItem = [href: string, label: string];

export function Brand({ name }: { name: string }): ReactNode {
  const t = name.trim();
  const i = t.search(/\s\S*$/);
  return i < 0 ? h("em", null, t) : h(Fragment, null, `${t.slice(0, i)} `, h("em", null, t.slice(i + 1)));
}

function NavRow({ items }: { items: NavItem[] }): ReactNode {
  return h(
    Fragment,
    null,
    ...items.flatMap(([href, label], i) => [
      h("a", { href }, label),
      i + 1 === items.length ? null : h("span", { className: "sep", "aria-hidden": "true" }, "·"),
    ]),
  );
}

export function TranslatePill({ href }: { href: string }): ReactNode {
  return h("a", { className: "pill", href }, h("span", { className: "g", "aria-hidden": "true" }, "文A"), " Translate");
}

export function ToggleButton(): ReactNode {
  return h(
    "button",
    { className: "toggle", id: "themeBtn", type: "button", "aria-label": "Theme" },
    h(
      "span",
      { className: "tglyphs", "aria-hidden": "true" },
      h("span", { className: "tglyph tg-cur" }, "◐"),
      h("span", { className: "tglyph tg-next" }, "☀"),
    ),
    h("span", { className: "tword" }, "System"),
  );
}

export function Topbar({ nav, children }: { nav: NavItem[]; children?: ReactNode }): ReactNode {
  return h(
    "div",
    { className: "topbar" },
    h("nav", { className: "topnav", "aria-label": "Site navigation" }, h(NavRow, { items: nav })),
    h("nav", { className: "topright", "aria-label": "Reader tools" }, children),
  );
}

export function SiteFooter({ links, tagline }: { links: NavItem[]; tagline: string }): ReactNode {
  return h(
    "footer",
    { className: "site-foot" },
    h("div", { className: "row" }, h(NavRow, { items: links })),
    h("p", { style: { margin: 0 } }, tagline),
  );
}

export function HiddenPointer({ url }: { url: string }): ReactNode {
  return h(
    "div",
    {
      "aria-hidden": "true",
      style: {
        position: "absolute",
        width: "1px",
        height: "1px",
        padding: 0,
        margin: "-1px",
        overflow: "hidden",
        clipPath: "inset(50%)",
        whiteSpace: "nowrap",
      },
    },
    `A Markdown version of this page is available at ${url}.`,
  );
}

export function Parts({ parts }: { parts: ReactNode[][] }): ReactNode {
  return h(Fragment, null, ...parts.flatMap((part, i) => [i ? " · " : null, h("span", { className: "kw" }, ...part)]));
}

export function SubMasthead(p: { name: string; title: string; kicker: ReactNode[][]; stat: ReactNode[][] }): ReactNode {
  return h(
    "header",
    { className: "masthead" },
    h("a", { className: "brandmark", href: "/" }, h(Brand, { name: p.name })),
    h("h1", { className: "h1" }, p.title),
    h(
      "div",
      { className: "sub" },
      h("span", { className: "kicker" }, h(Parts, { parts: p.kicker })),
      h("span", { className: "stat" }, h(Parts, { parts: p.stat })),
    ),
  );
}

export function OgImage({ url }: { url: string }): ReactNode {
  return h(
    Fragment,
    null,
    h("meta", { property: "og:image", content: url }),
    h("meta", { property: "og:image:width", content: "1200" }),
    h("meta", { property: "og:image:height", content: "630" }),
    h("meta", { name: "twitter:card", content: "summary_large_image" }),
  );
}

export interface Chrome {
  topbar: ReactNode;
  footer: ReactNode;
}

export interface DocumentProps {
  ctx: PageCtx;
  title: string;
  description: string;
  pageCss: string;
  extraHead?: ReactNode;
  scripts?: string[];
  chrome: Chrome;
  children?: ReactNode;
}

export function Document({
  ctx,
  title,
  description,
  pageCss,
  extraHead,
  scripts = [],
  chrome,
  children,
}: DocumentProps): ReactNode {
  const canonical = baseUrl(ctx.cfg);
  return h(
    "html",
    { lang: "en" },
    h(
      "head",
      null,
      h("meta", { charSet: "utf-8" }),
      h("meta", { name: "viewport", content: "width=device-width, initial-scale=1" }),
      h("title", null, title),
      h("link", { rel: "icon", href: FAVICON_HREF }),
      inlineScript(NO_FLASH_JS),
      h("link", { rel: "alternate", type: "application/atom+xml", title, href: `${canonical}/feed.xml` }),
      h("meta", { property: "og:title", content: title }),
      h("meta", { property: "og:description", content: description }),
      h("meta", { property: "og:type", content: "website" }),
      h("meta", { property: "og:url", content: canonical }),
      h("meta", { property: "og:site_name", content: title }),
      h("meta", { name: "description", content: description }),
      h(OgImage, { url: ogImageUrl(ctx.cfg) }),
      inlineStyle(`${fontFace(ctx.assets.fontUrl)}${ctx.assets.tokensCss}${chromeCss}${pageCss}`),
      extraHead,
    ),
    h(
      "body",
      null,
      h("a", { className: "skip", href: "#main" }, "Skip to content"),
      h("div", { className: "wrap" }, h("div", { className: "col" }, chrome.topbar, children, chrome.footer)),
      ...[...scripts, toggleJs].map(inlineScript),
    ),
  );
}

function footerLinks(cfg: SiteConfig): NavItem[] {
  const links: NavItem[] = [
    ["/", "Archive"],
    ["/sources", "Sources"],
    ["/threads", "Threads"],
    ["/stats", "Stats"],
    ["/feed.xml", "RSS"],
  ];
  if (cfg.sourceUrl) links.push([cfg.sourceUrl, "GitHub"]);
  links.push([privacyUrl(cfg), "Privacy"]);
  if (cfg.homepageUrl)
    links.push([cfg.homepageUrl, cfg.homepageUrl.replace(/^https:\/\//, "").replace(/^http:\/\//, "")]);
  return links;
}

const sublink = (href: string): ReactNode => h("a", { className: "sublink", href }, "Subscribe");

export function subChrome(cfg: SiteConfig, current: string, translatePath: string, tagline: string): Chrome {
  const nav: NavItem[] = [["/", "← Archive"]];
  for (const [href, label, key] of [
    ["/sources", "Sources", "sources"],
    ["/threads", "Threads", "threads"],
    ["/stats", "Stats", "stats"],
  ] as const) {
    if (key !== current) nav.push([href, label]);
  }
  return {
    topbar: h(
      Topbar,
      { nav },
      subscriptionsEnabled(cfg) ? sublink("/#subscribe") : null,
      h(TranslatePill, { href: `/translate?to=${translatePath}` }),
      h(ToggleButton),
    ),
    footer: h(SiteFooter, { links: footerLinks(cfg), tagline }),
  };
}

export const TAGLINE_ALL =
  "An automated daily briefing. Curated and fact-checked by Claude; no human edits any issue. © Sean Floyd";

export function indexChrome(cfg: SiteConfig): Chrome {
  const nav: NavItem[] = [
    ["/sources", "Sources"],
    ["/threads", "Threads"],
    ["/stats", "Stats"],
  ];
  return {
    topbar: h(
      Topbar,
      { nav },
      subscriptionsEnabled(cfg) ? sublink("#subscribe") : null,
      h(TranslatePill, { href: "/translate?to=/" }),
      h(ToggleButton),
    ),
    footer: h(SiteFooter, { links: footerLinks(cfg), tagline: TAGLINE_ALL }),
  };
}

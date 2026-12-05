import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { transform } from "lightningcss";
import { dates, isSafeUrl, readingTime, slugger, storyCounts, type RenderInput } from "./common.ts";
import { IssuePage } from "./web/page.ts";

const v = (major: number) => major << 16;
export const CSS_TARGETS = { safari: v(15), ios_saf: v(15), chrome: v(100), edge: v(100), firefox: v(91) };

export function minifyCss(css: string): string {
  return transform({
    code: Buffer.from(css),
    minify: true,
    filename: "digest.css",
    targets: CSS_TARGETS,
  }).code.toString();
}

export function renderWeb({ selections, now, issueNo, env, assets }: RenderInput): string {
  const slug = slugger();
  const d = dates(now);
  const { authorName, authorUrl, archiveUrl, digestDomain } = env;
  const notCovered = selections.not_covered_blurb?.trim();
  const authorLinked = isSafeUrl(authorUrl);
  const page = h(IssuePage, {
    title: `${env.digestName ?? "News Digest"} – ${d.long}`,
    styles: minifyCss(`${assets.tokens}\n${assets.styles}`),
    date: d,
    issueNo,
    readingTime: readingTime(selections),
    storyCounts: storyCounts(selections),
    selections,
    slugs: {
      mustKnow: selections.must_know.map((a) => slug(a.headline ?? "")),
      shouldKnow: selections.should_know.map((a) => slug(a.headline ?? "")),
    },
    archive: archiveUrl && isSafeUrl(archiveUrl) ? archiveUrl : null,
    privacy: authorLinked ? `${authorUrl.replace(/\/+$/, "")}/privacy` : null,
    subscribe: digestDomain ? `https://${digestDomain}/#subscribe` : null,
    notCovered: notCovered || null,
    author: authorName ? { name: authorName, url: authorLinked ? authorUrl : null } : null,
  });
  return `<!DOCTYPE html>${renderToStaticMarkup(page)}`;
}

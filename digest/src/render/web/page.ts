import { createElement as h, type ReactNode } from "react";
import type { Selections } from "../common.ts";
import { BriefStory, FullStory } from "./story.ts";

export interface PageProps {
  title: string;
  styles: string;
  date: { long: string; iso: string; filed: string; generated: string };
  issueNo: number | null;
  readingTime: string;
  storyCounts: string;
  selections: Selections;
  slugs: { mustKnow: string[]; shouldKnow: string[] };
  archive: string | null;
  privacy: string | null;
  subscribe: string | null;
  notCovered: string | null;
  author: { name: string; url: string | null } | null;
}

function Masthead(p: PageProps): ReactNode {
  return h(
    "header",
    null,
    h(
      "table",
      { role: "presentation", className: "masthead", width: "100%", cellPadding: 0, cellSpacing: 0 },
      h(
        "tbody",
        null,
        h(
          "tr",
          null,
          h("td", { className: "mh-brand" }, h("h1", { className: "brand" }, "Sean's Daily ", h("b", null, "Digest"))),
          h(
            "td",
            { className: "mh-issue" },
            ...(p.issueNo === null ? [] : [`No. ${p.issueNo}`, h("br")]),
            `Filed ${p.date.filed}`,
          ),
        ),
        h(
          "tr",
          null,
          h(
            "td",
            { colSpan: 2, className: "mh-dateline" },
            h("span", { className: "tick", "aria-hidden": "true" }, "■"),
            " ",
            h("time", { dateTime: p.date.iso }, p.date.long),
            " ",
            h("span", { className: "sep", "aria-hidden": "true" }, "/"),
            ` ${p.readingTime} `,
            h("span", { className: "sep", "aria-hidden": "true" }, "/"),
            ` ${p.storyCounts}`,
          ),
        ),
      ),
    ),
  );
}

function SectionHead({ num, id, name }: { num: string; id: string; name: string }): ReactNode {
  return h(
    "div",
    { className: "section" },
    h("span", { className: "num", "aria-hidden": "true" }, num),
    h("h2", { className: "name", id }, name),
    h("span", { className: "rule", "aria-hidden": "true" }),
  );
}

function Notice({ archive }: { archive: string | null }): ReactNode {
  return h(
    "p",
    { className: "notice" },
    h("span", { className: "tag" }, "AI-written"),
    "Written by Claude, an assistant that can make mistakes - verify anything important against the linked sources. Political leanings from ",
    archive === null
      ? "independent media assessors"
      : h("a", { href: `${archive}/sources` }, "independent media assessors"),
    ".",
  );
}

function Footer(p: PageProps): ReactNode {
  const links: ReactNode[] = [];
  if (p.archive !== null)
    links.push(h("a", { href: p.archive }, "Past digests"), h("a", { href: `${p.archive}/sources` }, "Sources"));
  if (p.privacy !== null) links.push(h("a", { href: p.privacy }, "Privacy"));
  if (p.subscribe !== null) links.push(h("a", { href: p.subscribe }, "Subscribe"));
  return h(
    "footer",
    null,
    h("nav", { "aria-label": "Digest footer" }, ...links.flatMap((l, i) => (i ? [" · ", l] : [l]))),
    p.notCovered === null ? null : h("p", { className: "not-covered" }, `Not covered today: ${p.notCovered}`),
    p.author
      ? h(
          "p",
          { className: "footer-meta" },
          "Made by ",
          p.author.url === null ? p.author.name : h("a", { href: p.author.url }, p.author.name),
        )
      : null,
    h("p", { className: "footer-meta generated-at" }, p.date.generated),
  );
}

export function IssuePage(p: PageProps): ReactNode {
  const { must_know, should_know } = p.selections;
  return h(
    "html",
    { lang: "en" },
    h(
      "head",
      null,
      h("meta", { charSet: "utf-8" }),
      h("meta", { name: "viewport", content: "width=device-width, initial-scale=1" }),
      h("title", null, p.title),
      h("style", { dangerouslySetInnerHTML: { __html: p.styles } }),
    ),
    h(
      "body",
      null,
      h(
        "div",
        { className: "paper" },
        h(Masthead, p),
        h(
          "main",
          { id: "main", tabIndex: -1 },
          h(Notice, { archive: p.archive }),
          h(
            "section",
            { "aria-labelledby": "s-mk" },
            h(SectionHead, { num: "01", id: "s-mk", name: "Must Know" }),
            ...must_know.map((story, i) => h(FullStory, { story, slug: p.slugs.mustKnow[i]!, first: i === 0 })),
          ),
          h(
            "section",
            { "aria-labelledby": "s-sk", className: "section-gap" },
            h(SectionHead, { num: "02", id: "s-sk", name: "Should Know" }),
            ...should_know.map((story, i) => h(BriefStory, { story, slug: p.slugs.shouldKnow[i]! })),
          ),
        ),
        h(Footer, p),
      ),
    ),
  );
}

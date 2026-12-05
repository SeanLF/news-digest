import { createElement as h, type ReactNode } from "react";
import { codePoints, type Story } from "../common.ts";
import { SourcesBox } from "./sources.ts";

interface StoryProps {
  story: Story;
  slug: string;
}

function Heading({ story, slug, className }: StoryProps & { className?: string }): ReactNode {
  const headline = story.headline ?? "";
  return h(
    "h3",
    className ? { className } : null,
    headline,
    h("a", { className: "anchor", href: `#${slug}`, "aria-label": `Copy link: ${codePoints(headline, 50)}` }),
  );
}

function Eyebrow({ story }: { story: Story }): ReactNode {
  const day = story.thread?.day ?? 0;
  if (day < 2) return null;
  const url = story.thread?.url;
  const label = [h("span", { className: "loc" }, "Ongoing"), ` · day ${day}`];
  return h(
    "p",
    { className: "eyebrow" },
    ...(url
      ? [h("a", { href: url, "aria-label": `Ongoing · day ${day} ↗ how this story developed` }, ...label, " ↗")]
      : label),
  );
}

const body = (story: Story) => (story.thread?.delta ?? "").trim() || (story.summary ?? "");

export function FullStory({ story, slug, first }: StoryProps & { first: boolean }): ReactNode {
  const why = story.why_it_matters ?? "";
  const varies = story.reporting_varies ?? [];
  return h(
    "article",
    { ...(first ? { className: "first" } : null), id: slug },
    h(Heading, { story, slug, className: "head" }),
    h(Eyebrow, { story }),
    h("p", { className: "lede" }, body(story)),
    why.trim()
      ? h("div", { className: "why" }, h("span", { className: "lbl" }, "Why it matters"), h("p", null, why))
      : null,
    varies.length
      ? h(
          "div",
          { className: "varies" },
          h("span", { className: "lbl" }, "How reporting varies"),
          ...varies.map((rv) => h("p", null, h("b", null, `${rv.source ?? ""}:`), ` ${rv.angle ?? ""}`)),
        )
      : null,
    h(SourcesBox, { story }),
  );
}

export function BriefStory({ story, slug }: StoryProps): ReactNode {
  return h(
    "article",
    { className: "brief", id: slug },
    h(Heading, { story, slug }),
    h(Eyebrow, { story }),
    h("p", { className: "summary" }, body(story)),
    h(SourcesBox, { story }),
  );
}

import { readFileSync } from "node:fs";
import { htmlEscape } from "escape-goat";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { roundHalfEven, slugify } from "./common.ts";
import {
  applyDecodedLinks,
  attachThreads,
  loadAssets,
  renderEmail,
  renderWeb,
  resolveArticleIds,
  type RenderInput,
  type Selections,
} from "./render.ts";

const REPO = new URL("../../../", import.meta.url).pathname;
const assets = loadAssets({ templates: `${REPO}digest/templates`, design: `${REPO}design` });
const edge = () =>
  JSON.parse(readFileSync(new URL("./fixtures/edge_selections.json", import.meta.url), "utf8")) as Selections;
const env = {
  digestName: "Digest",
  digestDomain: "news.example",
  archiveUrl: "https://news.example",
  authorName: "Sean",
  authorUrl: "https://author.example/",
};
const input = (selections: Selections): RenderInput => ({
  selections,
  now: new Date("2026-09-18T10:42:40Z"),
  issueNo: 277,
  env,
  assets,
});

describe("the Python's arithmetic and text rules", () => {
  it("rounds halves to even, as Python's round() does", () => {
    expect([0.5, 1.5, 2.5, 12.5, 62.5, 2.4, 2.6].map(roundHalfEven)).toEqual([0, 2, 2, 12, 62, 2, 3]);
  });
  it("slugs to ASCII, cut at 60 without a trailing hyphen, 'story' when nothing is left", () => {
    expect(slugify("Zürich café — 文A")).toBe("z-rich-caf-a");
    expect(slugify("!!!")).toBe("story");
    expect(slugify(`${"a".repeat(59)} b`)).toBe("a".repeat(59));
  });
});

describe("resolution", () => {
  const index = {
    A1: {
      name: "Reuters",
      url: "https://www.reuters.com/a",
      bias: "center",
      source_id: "reuters",
      original_title: "Deal signed - Reuters",
      wire: true,
    },
    A2: {
      name: "Straits Times",
      url: "https://st.example/a",
      bias: "center",
      source_id: "st",
      original_title: "Deal signed",
    },
    A3: { name: "BBC", url: "https://bbc.example/a", bias: "center", source_id: "bbc", original_title: "Another take" },
    A4: { name: "Broken", url: "https://x.example/a" },
  };
  it("resolves ids, keeps a verbatim repost for the sources box to group, and drops what it cannot resolve", () => {
    const sel: Selections = {
      must_know: [
        {
          headline: "h",
          sources: [{ article_id: "A2" }, { article_id: "A1" }, { article_id: "A3" }, { article_id: "A9" }],
        },
      ],
      should_know: [{ headline: "gone", sources: [{ article_id: "A4" }] }],
    };
    const out = resolveArticleIds(sel, index);
    expect(out.must_know[0]!.sources.map((s) => s.name)).toEqual(["Straits Times", "Reuters", "BBC"]);
    expect(out.should_know).toEqual([]);
  });
  it("tags an untagged article as wire copy when its full text opens with a wire dateline", () => {
    const sel: Selections = {
      must_know: [{ headline: "h", sources: [{ article_id: "A2" }, { article_id: "A3" }] }],
      should_know: [],
    };
    const fulltext = {
      A2: { text: "Deal signed LONDON, Sept 27 (AFP) - The deal" },
      A3: { text: "Another take on it." },
    };
    const out = resolveArticleIds(sel, index, fulltext);
    expect(out.must_know[0]!.sources.map((s) => s.wire_agency ?? null)).toEqual(["afp", null]);
  });
  it("names an angle's outlet from the index, not the writer's text", () => {
    const sel: Selections = {
      must_know: [
        {
          headline: "h",
          sources: [{ article_id: "A3" }],
          reporting_varies: [{ source: "British Broadcasting Corp", angle: "a", bias: "center", article_id: "A3" }],
        },
      ],
      should_know: [],
    };
    expect(resolveArticleIds(sel, index).must_know[0]!.reporting_varies).toEqual([
      { source: "BBC", angle: "a", bias: "center" },
    ]);
  });
  it("names an angle from wire copy after the agency, as the sources box does", () => {
    const sel: Selections = {
      must_know: [
        {
          headline: "h",
          sources: [{ article_id: "A2" }],
          reporting_varies: [{ source: "Straits Times", angle: "a", bias: "center", article_id: "A2" }],
        },
      ],
      should_know: [],
    };
    const fulltext = { A2: { text: "Deal signed LONDON, Sept 27 (AFP) - The deal" } };
    expect(resolveArticleIds(sel, index, fulltext).must_know[0]!.reporting_varies?.[0]?.source).toBe("AFP");
  });
  it("upgrades a decoded Google-News link and leaves the rest", () => {
    const sel: Selections = {
      must_know: [
        {
          sources: [
            { name: "Reuters", url: "https://news.google.com/rss/articles/X" },
            { name: "BBC", url: "https://bbc.example/a" },
          ],
        },
      ],
      should_know: [],
    };
    expect(
      applyDecodedLinks(sel, {
        "https://news.google.com/rss/articles/X": "https://www.reuters.com/x",
      }).must_know[0]!.sources.map((s) => s.url),
    ).toEqual(["https://www.reuters.com/x", "https://bbc.example/a"]);
  });
  it("attaches thread context by cluster, and to neither of two stories sharing one", () => {
    const sel: Selections = {
      must_know: [
        { cluster_id: "a", sources: [] },
        { cluster_id: "b", sources: [] },
        { cluster_id: "b", sources: [] },
      ],
      should_know: [],
    };
    const out = attachThreads(sel, { a: { day: 3, url: "/thread/1" }, b: { day: 4 } });
    expect(out.must_know.map((s) => s.thread?.day)).toEqual([3, undefined, undefined]);
  });
});

describe("the web issue", () => {
  it("fills placeholders literally: editorial text carrying $& and $1 survives", () => {
    const html = renderWeb(input(edge()));
    expect(html).toContain("Because $1 &amp; $&amp; and $&#x27; matter");
    expect(html).toContain('<a href="https://author.example/privacy">Privacy</a>');
    expect(html).toContain("it quotes {{DATE}} literally");
  });
});

const text = (s: string) =>
  s
    .replaceAll(/<[^>]+>/g, " ")
    .replaceAll("&nbsp;", " ")
    .replaceAll("&#x27;", "&#39;")
    .replaceAll(/\s+/g, " ");
const sourceCounts = (t: string) => [...t.matchAll(/(\d+) reports? · (\d+) outlets?/gi)].map((m) => `${m[1]}/${m[2]}`);
describe("email and web show the same issue", () => {
  it.each([
    ["edge", edge()],
    [
      "kitchen sink",
      JSON.parse(readFileSync(`${REPO}digest/src/render/fixtures/kitchensink_selections.json`, "utf8")) as Selections,
    ],
  ] as const)("%s", async (_n, sel) => {
    const web = text(renderWeb(input(sel)));
    const email = text(await renderEmail(input(sel)));
    let wAt = 0;
    let eAt = 0;
    for (const s of [...sel.must_know, ...sel.should_know]) {
      for (const field of [s.headline ?? "", s.summary ?? ""].filter((f) => !/\{\{[A-Z_]+\}\}/.test(f))) {
        const want = text(htmlEscape(field));
        const w = web.indexOf(want, wAt);
        const e = email.indexOf(want, eAt);
        expect(w, `web lacks ${field}`).toBeGreaterThanOrEqual(0);
        expect(e, `email lacks ${field}`).toBeGreaterThanOrEqual(0);
        wAt = w + 1;
        eAt = e + 1;
      }
    }
    expect(sourceCounts(web).length).toBeGreaterThan(0);
    expect(sourceCounts(email)).toEqual(sourceCounts(web));
  });
  it("shows editorial text that quotes a placeholder literally, as the email does", async () => {
    const sel = edge();
    expect(text(renderWeb(input(sel)))).toContain("it quotes {{DATE}} literally");
    expect(text(await renderEmail(input(sel)))).toContain("it quotes {{DATE}} literally");
  });
});

describe("the web stylesheet", () => {
  const css = /<style>([\s\S]*?)<\/style>/.exec(renderWeb(input(edge())))?.[1] ?? "";
  it("keeps media queries in the syntax older Safari reads", () => {
    expect(css).toMatch(/\(min-width:\s*760px\)/);
    expect(css).not.toMatch(/\(width\s*[<>]=?/);
  });
  it("keeps the underline thickness as its own property", () => {
    expect(css).toMatch(/text-decoration-thickness:/);
  });
});

const textSizesUnder12 = (html: string) =>
  [...html.matchAll(/font-size\s*[:=]\s*"?(\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1])).filter((n) => n > 1 && n < 12);

describe("small text", () => {
  it("sets nothing below 12px on the web issue", () => {
    expect(textSizesUnder12(renderWeb(input(edge())))).toEqual([]);
  });
  it("sets nothing below 12px in the email", async () => {
    expect(textSizesUnder12(await renderEmail(input(edge())))).toEqual([]);
  });
  it("keeps iOS and Windows from inflating the email's text, which no email skeleton prevents by itself", async () => {
    const head = /<head>[\s\S]*<\/head>/.exec(await renderEmail(input(edge())))?.[0] ?? "";
    expect(head).toMatch(/body\{[^}]*-webkit-text-size-adjust:100%/);
    expect(head).toMatch(/body\{[^}]*-ms-text-size-adjust:100%/);
  });
  it("zeroes the body's margin and padding in the head, as the MJML email did, so iPhone Mail adds no side inset of its own", async () => {
    const head = /<head>[\s\S]*<\/head>/.exec(await renderEmail(input(edge())))?.[0] ?? "";
    expect(head).toMatch(/body\{[^}]*margin:0/);
    expect(head).toMatch(/body\{[^}]*padding:0/);
  });
  it("keeps each part of the email dateline on one line", async () => {
    const email = await renderEmail(input(edge()));
    for (const part of ["Friday, September 18, 2026", "min read", "must-know"]) {
      expect(email).toMatch(new RegExp(`<span style="white-space:nowrap;?">[^<]*${part}`));
    }
  });
});

describe("the email's size", () => {
  it("keeps the biggest recent issue (run 349) under 100,000 bytes, short of Gmail's 102,400-byte clip", async () => {
    const run349 = JSON.parse(
      readFileSync(new URL("./fixtures/run349_selections.json", import.meta.url), "utf8"),
    ) as Selections;
    expect(Buffer.byteLength(await renderEmail(input(run349)))).toBeLessThan(100_000);
  });
  it("runs the react-email the spike measured, so a bump fails here and the email is re-checked for size and against screenshots before the pin moves", () => {
    expect(
      JSON.parse(readFileSync(new URL("../../node_modules/react-email/package.json", import.meta.url), "utf8")),
    ).toMatchObject({ version: "6.11.20" });
  });
});

const story = (sources: Selections["must_know"][number]["sources"]): Selections => ({
  must_know: [
    {
      headline: "Arrests near air base",
      summary: "Five men held.",
      why_it_matters: "A 999 call.",
      reporting_varies: [{ source: "FT", angle: "an Iran link", bias: "center" }],
      sources,
    },
  ],
  should_know: [],
});
describe("the sources box", () => {
  const fairford = story([
    {
      name: "Reuters",
      url: "https://reuters.example/a",
      bias: "center",
      original_title: "Five men held - Reuters",
      wire: true,
      wire_agency: "reuters",
    },
    {
      name: "Straits Times",
      url: "https://st.example/a",
      bias: "lean-right",
      original_title: "Police question five men",
      wire_agency: "reuters",
    },
    {
      name: "Guardian",
      url: "https://guardian.example/a",
      bias: "lean-left",
      original_title: "Minister hints services knew",
    },
  ]);
  const shared = story([
    { name: "A", url: "https://a.example/a", bias: "center", original_title: "Same words" },
    { name: "B", url: "https://b.example/a", bias: "lean-left", original_title: "Same words" },
  ]);

  it("counts reports and outlets on the web, with the reprint under its origin", () => {
    const web = renderWeb(input(fairford));
    expect(text(web)).toContain("2 reports · 3 outlets");
    expect(web).toMatch(
      /<li class="carrier"><span class="nm"><span class="rp">Republished by <\/span>Straits Times<span class="via"> · Lean right<\/span><\/span><ul class="arts"><li><a href="[^"]+">[^<]+<\/a><\/li><\/ul><\/li>/,
    );
    expect(web).toContain('<span class="via"> · wire</span>');
    expect(web).toContain('class="seg l"');
    expect(web).toContain('class="seg c"');
    expect(web).not.toContain('class="seg r"');
  });

  it("prints how the reports split by leaning beside the bar, not in its colours alone", () => {
    const { document } = new JSDOM(renderWeb(input(fairford))).window;
    const split = document.querySelector("summary.spread .split")!;
    expect(split.textContent).toBe("1 left · 1 center");
    expect(split.closest(".vh, [aria-hidden]")).toBeNull();
  });

  it("names the sources toggle for its story, with the counts", () => {
    expect(renderWeb(input(fairford))).toContain(
      '<summary class="spread" aria-label="Sources for Arrests near air base: 2 reports · 3 outlets · 1 left · 1 center">',
    );
  });

  it("puts a republisher running the wire's headline on one line, its name the link", () => {
    const web = renderWeb(
      input(
        story([
          {
            name: "Reuters",
            url: "https://reuters.example/a",
            bias: "center",
            original_title: "Five men held - Reuters",
            wire: true,
            wire_agency: "reuters",
          },
          {
            name: "Straits Times",
            url: "https://st.example/a",
            bias: "lean-right",
            original_title: "Five men held",
            wire_agency: "reuters",
          },
        ]),
      ),
    );
    expect(web).toContain(
      '<li class="carrier"><span class="nm"><span class="rp">Republished by </span><a class="out" href="https://st.example/a">Straits Times</a><span class="via"> · Lean right</span></span></li>',
    );
  });

  it("calls no one a republisher of shared copy, whose origin is unknown", () => {
    expect(renderWeb(input(shared))).not.toContain("Republished by");
  });

  it("shows identical untagged headlines as shared copy, unrated", () => {
    const web = renderWeb(input(shared));
    expect(text(web)).toContain("1 report · 2 outlets");
    expect(text(web)).toContain("Shared copy");
    expect(web).toContain('class="seg u"');
  });

  it("gives the email one line of counts and a link, and none of the box", async () => {
    const email = await renderEmail(input(fairford));
    expect(text(email)).toContain("2 reports · 3 outlets");
    expect(email).toMatch(
      /<a href="https:\/\/news\.example\/issues\/2026-09-18#arrests-near-air-base_sources"[^>]*>Sources and coverage →<\/a>/,
    );
    expect(text(email)).not.toContain("How reporting varies");
    expect(email).not.toMatch(/<td height="4"/);
  });

  it("links each story of the email to that story's closed sources box on the web", async () => {
    const run349 = input(
      JSON.parse(readFileSync(new URL("./fixtures/run349_selections.json", import.meta.url), "utf8")) as Selections,
    );
    const links = [...(await renderEmail(run349)).matchAll(/href="[^"#]*#([^"]+)"[^>]*>Sources and coverage/g)].map(
      (m) => m[1],
    );
    const { document } = new JSDOM(renderWeb(run349)).window;
    const boxes = [...document.querySelectorAll("article")].map(
      (a) => a.querySelector("details.srcbox:not([open])")?.id,
    );
    expect(links.length).toBeGreaterThan(10);
    expect(links).toEqual(boxes);
    expect([...document.querySelectorAll("article")].map((a) => `${a.id}_sources`)).toEqual(boxes);
  });

  it("keeps how reporting varies on the web", () => {
    expect(text(renderWeb(input(fairford)))).toContain("How reporting varies");
  });
});

const withClaims = (): Selections => {
  const sel = story([
    {
      article_id: "A1",
      name: "Reuters",
      url: "https://reuters.example/a",
      bias: "center",
      original_title: "Five men held - Reuters",
      wire: true,
      wire_agency: "reuters",
    },
    {
      article_id: "A2",
      name: "Straits Times",
      url: "https://st.example/a",
      bias: "lean-right",
      original_title: "Police question five men",
      wire_agency: "reuters",
    },
    {
      article_id: "A3",
      name: "Guardian",
      url: "https://guardian.example/a",
      bias: "lean-left",
      original_title: "Minister hints services knew",
    },
  ]);
  sel.must_know[0]!.claims = [
    { field: "summary", text: "five men questioned", supported_by: ["A2"] },
    { field: "summary", text: "Streeting's partial picture", supported_by: ["A3"] },
    { field: "headline", text: "arrests near the base", supported_by: ["A1", "A3"] },
  ];
  return sel;
};
const articleLink = (url: string, title: string) => `<li><a href="${url}">${title}</a></li>`;
const backs = (claims: string) =>
  `<span class="bk"><span class="vh"> — </span><span class="bk-k">Backs: </span>${claims}</span>`;
describe("what each report backs", () => {
  it("lists under each report what its articles back, when the story has claims", () => {
    const web = renderWeb(input(withClaims()));
    expect(web).toContain(
      `Reuters<span class="via"> · wire</span></span>${backs("five men questioned; arrests near the base")}`,
    );
    expect(web).toContain(`Guardian</span>${backs("Streeting&#x27;s partial picture; arrests near the base")}`);
  });
  it("links each article by its own headline, one or several alike, the outlet's name trimmed off the end", () => {
    const sel = withClaims();
    sel.must_know[0]!.sources.push({
      article_id: "A4",
      name: "Guardian",
      url: "https://guardian.example/b",
      bias: "lean-left",
      original_title: "Second take",
    });
    const web = renderWeb(input(sel));
    expect(web).toContain(`<span class="nm">Reuters<span class="via"> · wire</span></span>`);
    expect(web).toContain(`<ul class="arts">${articleLink("https://reuters.example/a", "Five men held")}</ul>`);
    expect(web).toContain(
      `<ul class="arts">${articleLink("https://guardian.example/a", "Minister hints services knew")}${articleLink("https://guardian.example/b", "Second take")}</ul>`,
    );
  });
  it("shows a headline its feed sent HTML-escaped as text, escaped once", () => {
    const web = renderWeb(
      input(
        story([
          {
            name: "Reuters",
            url: "https://reuters.example/a",
            bias: "center",
            original_title: "Why is Yemen&#x27;s Taiz &amp; Aden important?",
          },
        ]),
      ),
    );
    expect(web).toContain(">Why is Yemen&#x27;s Taiz &amp; Aden important?</a>");
  });
  it("names an untitled article whose link has no parseable host by its outlet, and still renders", () => {
    const web = renderWeb(input(story([{ name: "FT", url: "http://a b/x", bias: "center" }])));
    expect(web).toContain('<a href="http://a b/x">FT</a>');
  });
  it("heads an outlet with no rating as unrated, never with a blank heading", () => {
    const web = renderWeb(
      input(story([{ name: "Blog", url: "https://blog.example/a", bias: "", original_title: "A post" }])),
    );
    expect(web).toContain('<div class="src-grp u"><p class="src-gh">Unrated</p>');
    expect(web).not.toContain('<p class="src-gh"></p>');
    const spaces = renderWeb(
      input(story([{ name: "Blog", url: "https://blog.example/a", bias: " ", original_title: "A post" }])),
    );
    expect(spaces).toContain('<div class="src-grp u"><p class="src-gh">Unrated</p>');
  });
  it("names an untitled article by its site", () => {
    const web = renderWeb(input(story([{ name: "FT", url: "https://www.ft.com/content/abc", bias: "center" }])));
    expect(web).toContain('<a href="https://www.ft.com/content/abc">ft.com</a>');
  });
  it("labels nothing as backed when the story has no claims", () => {
    const sel = withClaims();
    delete sel.must_know[0]!.claims;
    expect(renderWeb(input(sel))).not.toContain('class="bk"');
  });
  it("groups the reports under one heading per leaning, far left to far right", () => {
    const web = renderWeb(input(withClaims()));
    const heads = [...web.matchAll(/<div class="src-grp (\w)"><p class="src-gh">([^<]+)<\/p>/g)].map(
      (m) => `${m[1]} ${m[2]}`,
    );
    expect(heads).toEqual(["l Lean left", "c Centre"]);
  });
});

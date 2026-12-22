import { parseArticles } from "../fetch/feeds.ts";
import { wireAgency, wireFromDateline, wireFromFullText } from "./wire.ts";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { TfidfMatcher, tokenize } from "./dedup.ts";
import { parse } from "csv-parse/sync";
import { capAcrossSources, indexRow, prepareArticles, MAX_SUMMARY_LENGTH, MAX_TITLE_LENGTH } from "./prepare.ts";
import { ArticleSchema, TRUNCATED } from "../contracts/article.ts";
import { articleFiles } from "../render/model/articles.ts";
import * as fc from "fast-check";
import { canonicalUrl, escapeHtml, fitSummary, stripHtml, truncate } from "./text.ts";

describe("prepare text helpers", () => {
  it("stores text in NFC, so a decomposed accent from a feed compares equal to a composed one", () => {
    expect(stripHtml("Cafe\u0301 de Flore")).toBe("Caf\u00e9 de Flore");
    expect(stripHtml("Caf&eacute;")).toBe("Caf\u00e9");
  });
  it("strips tags, decodes entities, collapses whitespace; escapes as Python's html.escape", () => {
    expect(stripHtml("<p>Tom &amp; Jerry&nbsp;&#39;s <b>show</b></p>\n ")).toBe("Tom & Jerry 's show");
    expect(escapeHtml(`a & "b" <c> 'd'`)).toBe("a &amp; &quot;b&quot; &lt;c&gt; &#x27;d&#x27;");
    expect(truncate("😀😀😀", 2)).toBe("😀😀");
  });
  it("canonicalises scheme, host, trailing slash and fragment, never path or query", () => {
    expect(canonicalUrl("HTTPS://Example.COM/News/a/?x=1#top")).toBe("https://example.com/News/a?x=1");
    expect(canonicalUrl("https://example.com/")).toBe("https://example.com");
  });
});

describe("dedup matcher", () => {
  it("drops punctuation and stopwords in every covered language", () => {
    expect(tokenize("The vote, in Berlin: der Kanzler!")).toEqual(["vote", "berlin", "kanzler"]);
  });
  it("finds a near-duplicate title and scores an unrelated one low", () => {
    const m = new TfidfMatcher([
      "Sweden centre-left wins election",
      "Japan raises rates",
      "Nigeria floods kill dozens",
    ]);
    expect(m.findMostSimilar("Sweden centre-left wins election, SVT says").headline).toBe(
      "Sweden centre-left wins election",
    );
    expect(m.findMostSimilar("Mars rover finds ice").score).toBe(0);
  });
});

const src = (id: string) => ({ id, name: id, bias: "center", factuality: "high", perspective: "global" });
const f = (title: string, url: string) => ({ title, url, published: "2026-09-18", summary: "<b>s</b>" });

describe("prepareArticles", () => {
  it("scrubs links out of titles and summaries by default", () => {
    const out = prepareArticles(
      [src("hn")],
      new Map([
        [
          "hn",
          [
            {
              title: "Jemalloc 5.4",
              url: "https://hn.test/1",
              published: "",
              summary: "Article URL: https://github.com/jemalloc",
            },
          ],
        ],
      ]),
      [],
    );
    expect(out.articles[0]!.ninjs.descriptions![0]!.value).toBe("Article URL: [link]");
  });
  it("scrubs before the cap, so a link straddling the cap leaves no partial URL", () => {
    const summary = `${"x ".repeat((MAX_SUMMARY_LENGTH - 4) / 2)}https://github.com/jemalloc/jemalloc/releases`;
    const out = prepareArticles(
      [src("hn")],
      new Map([["hn", [{ title: "T", url: "https://hn.test/1", published: "", summary }]]]),
      [],
    );
    const kept = out.articles[0]!.ninjs.descriptions![0]!.value;
    expect(out.articles[0]!.truncated).toEqual({ summary: true });
    expect(kept.endsWith(TRUNCATED)).toBe(false);
    expect(kept.length).toBeLessThanOrEqual(MAX_SUMMARY_LENGTH);
    expect(kept).not.toMatch(/http|github|\[li(?!nk\])/);
  });
  it("keeps a summary whole up to the cap, and an apostrophe stays an apostrophe", () => {
    const summary = `<p>${"Le RN se dit prêt à ne pas bloquer le budget l'an prochain. ".repeat(10).trim()}</p>`;
    const out = prepareArticles(
      [src("le_monde")],
      new Map([["le_monde", [{ title: "T", url: "https://lm.test/1", published: "", summary }]]]),
      [],
    );
    expect(out.articles[0]!.ninjs.descriptions![0]!.value).toBe(stripHtml(summary));
  });
  it("drops the Guardian's trailing Continue reading link text", () => {
    const out = prepareArticles(
      [src("the_guardian")],
      new Map([
        [
          "the_guardian",
          [
            {
              title: "T",
              url: "https://g.test/1",
              published: "",
              summary: "<p>Kharkiv clears up.</p> <a>Continue reading...</a>",
            },
          ],
        ],
      ]),
      [],
    );
    expect(out.articles[0]!.ninjs.descriptions![0]!.value).toBe("Kharkiv clears up.");
  });
  it("numbers survivors in source order, drops unsafe and repeated URLs and recent titles", () => {
    const out = prepareArticles(
      [src("a"), src("b")],
      new Map([
        ["b", [f("B one", "https://b.test/1")]],
        [
          "a",
          [
            f("A one", "https://a.test/1"),
            f("A dup", "https://A.test/1/"),
            f("A ftp", "ftp://a.test/2"),
            f("Japan raises rates", "https://a.test/3"),
          ],
        ],
      ]),
      ["Japan raises rates"],
    );
    expect(out.articles.map((a) => [a.id, a.ninjs.headlines[0]!.value])).toEqual([
      ["A1", "A one"],
      ["A2", "B one"],
    ]);
    expect(out.urlDuplicates).toBe(1);
    expect(out.filtered.map((x) => x.title)).toEqual(["Japan raises rates"]);
    expect(articleFiles(out.articles).get("articles_1.csv")).toBe(
      "article_id,source_id,title,published,summary\nA1,a,A one,2026-09-18,s\nA2,b,B one,2026-09-18,s\n",
    );
  });
});

const entries = (rows: Parameters<typeof f>[0][], authors: (string | null)[]) =>
  prepareArticles(
    [src("a")],
    new Map([["a", rows.map((t, i) => ({ ...f(t, `https://a.test/${i}`), author: authors[i] ?? null }))]]),
    [],
  ).articles;
const rows = (articles: ReturnType<typeof prepareArticles>["articles"]) =>
  Object.fromEntries(articles.map((a) => [a.ninjs.altIds[0]!.value, indexRow(a, src("a"))]));

describe("index author", () => {
  it("an entry has author when the stored row has a non-empty one, and none otherwise", () => {
    const index = rows(entries(["One", "Two", "Three", "Four"], ["Jane Doe", "", null, null]));
    expect(index["A1"]!.author).toBe("Jane Doe");
    for (const id of ["A2", "A3", "A4"]) expect("author" in index[id]!).toBe(false);
  });
  it("an index from rows without authors is byte-identical to one from rows that never had the field", () => {
    const withNull = rows(entries(["One", "Two"], [null, null]));
    const without = prepareArticles(
      [src("a")],
      new Map([["a", [f("One", "https://a.test/0"), f("Two", "https://a.test/1")]]]),
      [],
    ).articles;
    expect(JSON.stringify(withNull)).toBe(JSON.stringify(rows(without)));
  });
});

describe("wire detection", () => {
  it("matches an agency exactly, never as a substring", () => {
    expect(wireAgency("  The Associated Press. ")).toBe("associated press");
    expect(wireAgency("Reuters Institute")).toBeNull();
    expect(wireAgency("Michael Bloomberg")).toBeNull();
  });
  it("reads a dateline at the start of a body", () => {
    expect(wireFromDateline("WASHINGTON (Reuters) - The Senate voted")).toBe("reuters");
    expect(wireFromDateline("By Jane Doe RIO DE JANEIRO, July 24 (AP) — Police")).toBe("ap");
    expect(wireFromDateline("Officials told AP the talks stalled")).toBeNull();
  });
  it("reads a dateline after the headline an extracted article opens with", () => {
    expect(
      wireFromFullText(
        "US Senate rejects resolution curbing Trump's Iran war powers WASHINGTON, Sept 24 (Reuters) - The US Senate on",
      ),
    ).toBe("reuters");
    expect(
      wireFromFullText(
        "Iran's army voices readiness for potential renewed US attack DUBAI, Sept 27 (Reuters) - Iran's armed forces",
      ),
    ).toBe("reuters");
    expect(
      wireFromFullText("Talks stall By Samia Nakhoul and Parisa Hafezi DUBAI/LONDON, Sept 24 (Reuters) - Talks"),
    ).toBe("reuters");
    expect(
      wireFromFullText("Men arrested at UK air base By Toby Shepheard FAIRFORD, England, Sept 27 (Reuters) - Police"),
    ).toBe("reuters");
    expect(
      wireFromFullText(
        "Netanyahu visited Abu Dhabi on Sunday, Israeli official says Sept 27 (Reuters) - Israeli Prime",
      ),
    ).toBe("reuters");
    expect(wireFromFullText("Strike kills 12 BEIRUT, Sept 24 (Reuters) - 12 people were killed")).toBe("reuters");
    expect(wireFromFullText("Macron speaks PARIS, Sept 24 (AFP) - Élysée Palace said")).toBe("afp");
  });
  it("takes no credit that is not a dateline", () => {
    expect(wireFromFullText("Oil jumps. Prices rose, the minister told Reuters (Reuters) on Monday")).toBeNull();
    expect(wireFromFullText("A spokesperson said (AP) sources were wrong - later")).toBeNull();
    expect(wireFromFullText(`${"x ".repeat(400)}PARIS (AFP) - late in the text`)).toBeNull();
    expect(wireFromFullText("Officials met with NATO (AP) - leaders said the alliance")).toBeNull();
    expect(wireFromFullText("The ECB (AP) - policymakers voted")).toBeNull();
    expect(wireFromFullText("PARIS SAINT-GERMAIN (AFP) - the club said")).toBeNull();
    expect(wireFromFullText("Storm hits coast MANILA (AP) — A storm")).toBeNull();
    expect(wireFromFullText("the vote on Sept 24 (AP) - which side wins is unclear")).toBeNull();
    expect(wireFromFullText("Officials said on Sept 24 (Reuters) - talks continue mid-article")).toBeNull();
  });
});

describe("capAcrossSources (mise run digest:start --limit N)", () => {
  const fetched = new Map([
    ["a", ["a1", "a2", "a3", "a4"]],
    ["b", ["b1"]],
    ["c", ["c1", "c2"]],
  ]);
  it("takes one article per source in turn, keeping each source's order, until the limit", () => {
    expect([...capAcrossSources(fetched, 4)]).toEqual([
      ["a", ["a1", "a2"]],
      ["b", ["b1"]],
      ["c", ["c1"]],
    ]);
  });
  it("still sees every source when the limit is at least the number of sources", () => {
    expect([...capAcrossSources(fetched, 3).keys()]).toEqual(["a", "b", "c"]);
  });
  it("leaves everything when there is no limit or it is above the total", () => {
    expect(capAcrossSources(fetched, undefined)).toBe(fetched);
    expect([...capAcrossSources(fetched, 50)]).toEqual([...fetched]);
  });
});

describe("fitSummary", () => {
  it("leaves a summary at or under the cap alone, final punctuation or not", () => {
    expect(fitSummary("Even history’s greatest investor had lean years", 100)).toEqual({
      text: "Even history’s greatest investor had lean years",
      cut: false,
    });
  });
  it("a source's own trailing ellipsis is a cut: the ellipsis becomes the marker and every whole word stays", () => {
    expect(fitSummary("Exports slowed. Shipments rose 12% in November, beating forecasts of...", 1500)).toEqual({
      text: `Exports slowed. Shipments rose 12% in November, beating forecasts of`,
      cut: true,
    });
    expect(fitSummary("Running for the National People’s Party, or NPP,…", 1500)).toEqual({
      text: `Running for the National People’s Party, or NPP,`,
      cut: true,
    });
  });
  it("over the cap, cuts at the last word boundary inside it, never mid-word, and marks the cut", () => {
    expect(fitSummary("Le Rassemblement national se dit prêt à ne pas bloquer", 41)).toEqual({
      text: `Le Rassemblement national se dit prêt à`,
      cut: true,
    });
    expect(fitSummary("The U.S. envoy said talks would go on", 20)).toEqual({ text: `The U.S. envoy said`, cut: true });
  });
  it("a summary that is only an ellipsis is empty, not a bare marker", () => {
    expect(fitSummary("...", 1500)).toEqual({ text: "", cut: false });
  });
  it("counts characters, not UTF-16 units", () => {
    expect(fitSummary("😀😀 😀😀", 2)).toEqual({ text: `😀😀`, cut: true });
  });
});

describe("fetch to prepare", () => {
  it("a Guardian item longer than any old cap reaches the model whole, without Continue reading", () => {
    const para =
      "In the east of Kharkiv, 20 miles from the Russian border, the impact of the previous night’s bombing is all too evident. ";
    const body = `<rss version="2.0"><channel><title>G</title><item><title>City of broken glass</title><link>https://g.test/k</link><description>${escapeHtml(`<p>${para.repeat(6)}</p> <a href="https://g.test/k">Continue reading...</a>`)}</description></item></channel></rss>`;
    const fetched = parseArticles(body);
    const out = prepareArticles([src("the_guardian")], new Map([["the_guardian", fetched]]), []);
    expect(out.articles[0]!.ninjs.descriptions![0]!.value).toBe(para.repeat(6).trim());
  });
});

describe("prepareArticles as a corpus", () => {
  it("returns ArticleSchema-valid articles, a cut one marked truncated with no marker in its text", () => {
    const long = `${"word ".repeat(400)}end`;
    const out = prepareArticles(
      [src("a")],
      new Map([
        [
          "a",
          [
            { title: "Cut", url: "https://a.test/1", published: "2026-09-18", summary: long, author: "Jane Doe" },
            { title: "Whole", url: "https://a.test/2", published: "", summary: "short" },
          ],
        ],
      ]),
      [],
    );
    const [cut, whole] = z.array(ArticleSchema).parse(JSON.parse(JSON.stringify(out.articles)));
    expect(cut!.truncated).toEqual({ summary: true });
    expect(cut!.ninjs.descriptions![0]!.value).not.toContain(TRUNCATED);
    expect(cut!.ninjs.by).toBe("Jane Doe");
    expect(cut!.ninjs.firstCreated).toBe("2026-09-18");
    expect(whole!.truncated).toBeUndefined();
    expect(whole!.ninjs.firstCreated).toBeUndefined();
    expect(articleFiles(out.articles).get("articles_1.csv")).toContain(`${TRUNCATED}\n`);
  });
});

describe("the corpus holds plain text and the model's CSV escapes it", () => {
  const unit = fc.constantFrom("a", "&", "<", ">", '"', "'", " ", "é", "amp;", "&amp;", "&#x27;", "x");
  const text = fc.array(unit, { minLength: 1, maxLength: 40 }).map((p) => p.join(""));
  it("for any title and summary, corpus.json holds them unescaped and articles_1.csv holds them escaped exactly as before", async () => {
    await fc.assert(
      fc.property(text, text, (title, summary) => {
        const out = prepareArticles(
          [src("hn")],
          new Map([["hn", [{ title, url: "https://hn.test/1", published: "", summary }]]]),
          [],
          { scrubLinks: false },
        );
        const article = out.articles[0]!;
        const plainTitle = truncate(stripHtml(title), MAX_TITLE_LENGTH);
        const plainSummary = fitSummary(stripHtml(summary), MAX_SUMMARY_LENGTH).text;
        expect(article.ninjs.headlines[0]!.value).toBe(plainTitle);
        expect(article.ninjs.descriptions?.[0]?.value).toBe(plainSummary || undefined);
        const row = parse<Record<string, string>>(articleFiles(out.articles).get("articles_1.csv")!, {
          columns: true,
        })[0]!;
        expect(row["title"]).toBe(escapeHtml(plainTitle));
        expect(row["summary"]).toBe(escapeHtml(plainSummary));
      }),
    );
  });
});

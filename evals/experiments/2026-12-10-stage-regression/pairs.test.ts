import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildPairs,
  collectCitedIds,
  createRunContextCache,
  parseArticlesCsv,
  parseCorpusArticles,
  parseRunArtifacts,
  renderContext,
  renderOutput,
  sqlForRun,
  type RunContext,
} from "./pairs.ts";

const row = (output: unknown) => ({
  vars: { run: (output as { run?: number }).run ?? 1 },
  response: { output: JSON.stringify(output) },
});

const selectArtifact = {
  must_know: [{ cluster_index: 0, article_ids: ["A1", "A2"] }],
  should_know: [{ cluster_index: 99, article_ids: ["A9"] }],
  not_covered_blurb: "We held back a regional story.",
};

describe("buildPairs", () => {
  it("skips rows with no artifact and counts them", () => {
    const { pairs, skipped } = buildPairs([
      {
        source: "replay-x.json",
        data: [
          row({ mode: "select", run: 379, artifact: null, failure: { error: "boom" }, reference: selectArtifact }),
          row({ mode: "select", run: 379, artifact: selectArtifact, reference: selectArtifact }),
        ],
      },
    ]);
    assert.equal(pairs.length, 1);
    assert.equal(skipped, 1);
    assert.equal(pairs[0]?.mode, "select");
    assert.equal(pairs[0]?.run, 379);
  });

  it("gives distinct ids to repeated reps of the same run and is deterministic", () => {
    const source = {
      source: "replay-x.json",
      data: [
        row({ mode: "select", run: 379, artifact: selectArtifact, reference: selectArtifact }),
        row({ mode: "select", run: 379, artifact: selectArtifact, reference: selectArtifact }),
      ],
    };
    const first = buildPairs([source]);
    const second = buildPairs([source]);
    assert.deepEqual(first, second);
    assert.notEqual(first.pairs[0]?.id, first.pairs[1]?.id);
    assert.ok(first.pairs[0]?.id.includes("379"));
  });

  it("assigns newIs deterministically per id, with both sides occurring", () => {
    const rows = Array.from({ length: 24 }, (_, i) =>
      row({ mode: "select", run: 300 + i, artifact: selectArtifact, reference: selectArtifact }),
    );
    const { pairs } = buildPairs([{ source: "replay-many.json", data: rows }]);
    const again = buildPairs([{ source: "replay-many.json", data: rows }]);
    assert.deepEqual(pairs.map((p) => p.newIs), again.pairs.map((p) => p.newIs));
    assert.ok(pairs.some((p) => p.newIs === "A"));
    assert.ok(pairs.some((p) => p.newIs === "B"));
    assert.ok(pairs.every((p) => p.newIs === "A" || p.newIs === "B"));
  });

  it("renders context when present and leaves it empty-string when absent", () => {
    const withContext = buildPairs([
      {
        source: "replay-c.json",
        data: [
          row({
            mode: "write",
            run: 7,
            artifact: { must_know: [{ headline: "H", summary: "S", sources: [] }] },
            reference: { must_know: [{ headline: "H", summary: "S", sources: [] }] },
            context: { request: "write about the flood", articles: [{ id: "A1", title: "Flood hits town" }] },
          }),
        ],
      },
    ]);
    assert.match(withContext.pairs[0]?.context ?? "", /write about the flood/);
    assert.match(withContext.pairs[0]?.context ?? "", /Flood hits town/);

    const without = buildPairs([
      { source: "replay-c.json", data: [row({ mode: "select", run: 379, artifact: selectArtifact, reference: selectArtifact })] },
    ]);
    assert.equal(without.pairs[0]?.context, "");
  });
});

describe("renderContext", () => {
  it("renders strings as-is and objects readably", () => {
    assert.equal(renderContext("plain text"), "plain text");
    assert.match(renderContext({ clusters: [{ story: "Heatwave", article_ids: ["A3"] }] }), /Heatwave/);
    assert.equal(renderContext(undefined), "");
    assert.equal(renderContext(null), "");
  });
});

describe("renderOutput select", () => {
  it("resolves cluster story names via context clusters", () => {
    const text = renderOutput("select", selectArtifact, {
      clusters: [
        { story: "Iran talks resume", article_ids: ["A1", "A2"] },
        { story: "Heatwave in France", article_ids: ["A3"] },
      ],
    });
    assert.match(text, /must_know \(1\)/);
    assert.match(text, /cluster 0/);
    assert.match(text, /Iran talks resume/);
    assert.match(text, /A1, A2/);
  });

  it("falls back to cluster index and article ids when no clusters are carried", () => {
    const text = renderOutput("select", selectArtifact, undefined);
    assert.match(text, /cluster 99/);
    assert.match(text, /A9/);
    assert.match(text, /We held back a regional story\./);
  });

  it("resolves via clusters carried on the replay output wrapper", () => {
    const { pairs } = buildPairs([
      {
        source: "replay-s.json",
        data: [
          row({
            mode: "select",
            run: 379,
            clusters: [{ story: "Iran talks resume", article_ids: ["A1", "A2"] }],
            artifact: selectArtifact,
            reference: selectArtifact,
          }),
        ],
      },
    ]);
    assert.match(pairs[0]?.a ?? "", /Iran talks resume/);
  });
});

describe("renderOutput attribute", () => {
  it("renders per-story claims with supported_by and differs", () => {
    const artifact = {
      input: JSON.stringify([
        {
          key: "S1",
          headline: "Pilot rescued near Hormuz",
          ids: ["A1", "A2"],
          claims: [
            { field: "headline", text: "Pilot rescued", supported_by: ["A1"] },
            { field: "summary", text: "Five killed", supported_by: ["A1"] },
          ],
        },
      ]),
      stories: {
        S1: {
          complete: true,
          unverified: [],
          stale: [{ field: "summary", text: "old claim", article_id: "A2" }],
          claims: [
            { field: "headline", text: "Pilot rescued", supported_by: ["A1"], differs: [] },
            { field: "summary", text: "Five killed", supported_by: [], differs: [{ article_id: "A2", quote: "Two killed, officials say" }] },
          ],
        },
      },
    };
    const text = renderOutput("attribute", artifact, undefined);
    assert.match(text, /Pilot rescued near Hormuz/);
    assert.match(text, /supported_by: A1/);
    assert.match(text, /differs: A2/);
    assert.match(text, /Two killed, officials say/);
    assert.doesNotMatch(text, /\[object Object\]/);
    assert.match(text, /old claim/);
  });
});

describe("renderOutput coherence", () => {
  it("renders dropped and kept claims with pass/fail and reasons", () => {
    const text = renderOutput(
      "coherence",
      {
        results: [
          {
            story_id: "S1",
            headline: "Talks resume",
            article_ids: ["A1"],
            pass: false,
            reason: "summary: claims 50 killed but source says 12",
            failed_fields: ["summary"],
            failure_kinds: { summary: "contradicted" },
            claims: [
              { field: "summary", text: "talks resumed", supported_by: ["A1"] },
              { field: "summary", text: "50 killed", supported_by: [] },
            ],
          },
          {
            story_id: "S2",
            headline: "Heat kills four",
            article_ids: ["A3"],
            pass: true,
            reason: "Matches source articles",
            claims: [{ field: "headline", text: "four killed", supported_by: ["A3"] }],
          },
        ],
      },
      undefined,
    );
    assert.match(text, /S1 FAIL/);
    assert.match(text, /failed_fields: summary/);
    assert.match(text, /kept.*talks resumed/);
    assert.match(text, /dropped.*50 killed/);
    assert.match(text, /S2 PASS/);
  });
});

describe("renderOutput cluster", () => {
  it("renders cluster stories with sizes", () => {
    const text = renderOutput(
      "cluster",
      {
        clusters: [
          { story: "Iran talks", article_ids: ["A1", "A2"] },
          { story: "Heatwave", article_ids: ["A3"] },
        ],
      },
      undefined,
    );
    assert.match(text, /cluster 0/);
    assert.match(text, /Iran talks.*2 articles/);
    assert.match(text, /Heatwave.*1 article/);
  });
});

describe("renderOutput repair", () => {
  it("renders before and after per story from the carried input", () => {
    const artifact = {
      input: JSON.stringify([
        {
          story_id: "S5",
          article_ids: ["A1"],
          failed_fields: ["headline"],
          reason: "headline: 50 killed unsupported",
          failure_kinds: { headline: "unsupported" },
          fields: { headline: "Fifty killed in talks collapse", summary: "Talks collapsed.", why_it_matters: "" },
        },
      ]),
      results: [{ story_id: "S5", action: "deleted_unsupported", headline: "Talks collapse" }],
    };
    const text = renderOutput("repair", artifact, undefined);
    assert.match(text, /S5/);
    assert.match(text, /before.*Fifty killed in talks collapse/);
    assert.match(text, /after.*Talks collapse/);
    assert.match(text, /deleted_unsupported/);
  });

  it("renders plain patch results without a carried input", () => {
    const text = renderOutput(
      "repair",
      { results: [{ story_id: "S2", action: "corrected", summary: "A shorter true summary." }] },
      undefined,
    );
    assert.match(text, /S2/);
    assert.match(text, /A shorter true summary\./);
  });
});

describe("renderOutput write", () => {
  it("renders draft headline, summary, why_it_matters, sources and reporting_varies", () => {
    const text = renderOutput(
      "write",
      {
        must_know: [
          {
            story_id: "S1",
            headline: "Talks resume",
            summary: "Delegates met in Geneva.",
            why_it_matters: "A deal would reopen shipping.",
            sources: [{ article_id: "A1" }, { article_id: "A2" }],
            reporting_varies: [{ article_id: "A2", source: "Reuters", angle: "frames it as a breakthrough", bias: "neutral" }],
          },
        ],
        should_know: [{ story_id: "S2", headline: "Heatwave peaks", summary: "Temperatures hit 40C.", sources: [{ article_id: "A3" }] }],
      },
      undefined,
    );
    assert.match(text, /headline: Talks resume/);
    assert.match(text, /why_it_matters: A deal would reopen shipping\./);
    assert.match(text, /sources: A1, A2/);
    assert.match(text, /frames it as a breakthrough/);
    assert.match(text, /Temperatures hit 40C\./);
  });
});

describe("renderOutput threads", () => {
  it("renders link decisions", () => {
    const text = renderOutput(
      "threads",
      {
        links: [
          { story: 0, thread: 3 },
          { story: 1, thread: null },
        ],
      },
      undefined,
    );
    assert.match(text, /story 0 -> thread 3/);
    assert.match(text, /story 1 -> NEW/);
  });

  it("renders synthesised installment text", () => {
    const text = renderOutput(
      "threads",
      {
        whats_new: [{ fact: "Delegates announced a ceasefire date.", sources: ["A1", "A2"] }],
        resolved: [{ question: "When will talks resume?", how: "Geneva meeting set for Monday." }],
        new_questions: ["Will the ceasefire hold?"],
        still_open: ["Who monitors the border?"],
      },
      undefined,
    );
    assert.match(text, /Delegates announced a ceasefire date\./);
    assert.match(text, /sources: A1, A2/);
    assert.match(text, /When will talks resume\?/);
    assert.match(text, /Will the ceasefire hold\?/);
    assert.match(text, /Who monitors the border\?/);
  });

  it("renders assignments with new/continued outcomes", () => {
    const text = renderOutput(
      "threads",
      {
        assignments: [
          { thread_id: 3, is_new: false, story: "Iran talks", article_ids: ["A1"] },
          { thread_id: 9, is_new: true, story: "Heatwave", article_ids: ["A3"] },
        ],
      },
      undefined,
    );
    assert.match(text, /thread 3.*continued.*Iran talks/);
    assert.match(text, /thread 9.*new.*Heatwave/);
  });
});

describe("renderOutput write stories shape", () => {
  const storiesArtifact = {
    stories: [
      {
        story_id: "S4",
        draft: {
          plan: { index: 3, tier: "should_know", storyIds: ["A1", "A73"], contextIds: ["A1", "A73"], clusterIndex: 0 },
          story: {
            story_id: "S4",
            headline: "New headline four",
            summary: "New summary one. New summary two.",
            why_it_matters: "New why it matters.",
            deck: "New deck prose.",
            sources: [{ article_id: "A1" }],
            reporting_varies: [{ source: "AP", angle: "Frames it differently", bias: "Center", article_id: "A73" }],
          },
        },
      },
    ],
  };

  it("renders only reader-facing draft.story prose, with other prose fields, and no plan ids", () => {
    const text = renderOutput("write", storiesArtifact, undefined);
    assert.match(text, /S4/);
    assert.match(text, /headline: New headline four/);
    assert.match(text, /summary: New summary one\. New summary two\./);
    assert.match(text, /why_it_matters: New why it matters\./);
    assert.match(text, /deck: New deck prose\./);
    assert.match(text, /reporting_varies \[A73\] AP: Frames it differently \(bias: Center\)/);
    assert.doesNotMatch(text, /storyIds|contextIds|clusterIndex|should_know/);
  });
});

describe("renderOutput threads installments array", () => {
  it("renders each installment prose and facts with source ids, excluding cited_ids", () => {
    const text = renderOutput(
      "threads",
      [
        {
          thread_id: 1226,
          whats_new: [{ fact: "Delegates announced a ceasefire date.", sources: ["A44", "A102"] }],
          resolved: [{ question: "When will talks resume?", how: "Geneva meeting set for Monday." }],
          new_questions: ["Will the ceasefire hold?"],
          still_open: ["Who monitors the border?"],
          cited_ids: ["A44", "A102", "A999"],
          note: "Extra installment prose.",
        },
        {
          thread_id: 1347,
          whats_new: [{ fact: "Markets fell on Monday.", sources: ["A7"] }],
          resolved: [],
          new_questions: [],
          still_open: [],
          cited_ids: ["A7"],
        },
      ],
      undefined,
    );
    assert.match(text, /thread 1226:/);
    assert.match(text, /- whats_new: Delegates announced a ceasefire date\. \(sources: A44, A102\)/);
    assert.match(text, /- resolved: When will talks resume\? — Geneva meeting set for Monday\./);
    assert.match(text, /- new_question: Will the ceasefire hold\?/);
    assert.match(text, /- still_open: Who monitors the border\?/);
    assert.match(text, /- note: Extra installment prose\./);
    assert.match(text, /thread 1347:/);
    assert.match(text, /Markets fell on Monday\./);
    assert.doesNotMatch(text, /cited_ids|A999/);
  });
});

const clusterInfo = (story: string, n: number) => ({
  story,
  article_ids: Array.from({ length: n }, (_, i) => `A${1000 + n * 100 + i}`),
});

describe("run artifact parsing", () => {
  it("parses articles CSV with quoted commas, quotes and newlines, unescaping entities and stripping the truncated marker", () => {
    const csv = [
      "article_id,source_id,title,published,summary",
      'A1,src,"Title, with comma",2026-01-01T00:00:00Z,"Fish &amp; chips arrived. [truncated]"',
      'A2,src,"He said ""go""",2026-01-01T00:00:00Z,"Line one\nline two"',
    ].join("\n");
    const articles = parseArticlesCsv(csv);
    assert.equal(articles.get("A1")?.title, "Title, with comma");
    assert.equal(articles.get("A1")?.summary, "Fish & chips arrived.");
    assert.equal(articles.get("A2")?.title, 'He said "go"');
    assert.match(articles.get("A2")?.summary ?? "", /Line one\sline two/);
  });

  it("parses corpus.json ninjs headline and summary descriptions", () => {
    const articles = parseCorpusArticles([
      {
        id: "A9",
        sourceId: "src",
        ninjs: {
          headlines: [
            { role: "kicker", value: "Wrong" },
            { role: "main", value: "Right headline" },
          ],
          descriptions: [{ role: "summary", value: "Right summary" }],
        },
      },
      { id: "A10", ninjs: { headlines: [{ value: "Only headline" }] } },
    ]);
    assert.equal(articles.get("A9")?.title, "Right headline");
    assert.equal(articles.get("A9")?.summary, "Right summary");
    assert.equal(articles.get("A10")?.title, "Only headline");
    assert.equal(articles.get("A10")?.summary, "");
  });

  it("prefers corpus.json over articles CSV and parses fulltext string and object forms", () => {
    const ctx = parseRunArtifacts([
      { name: "clusters.json", content: JSON.stringify({ clusters: [{ story: "S", article_ids: ["A1"] }] }) },
      { name: "articles_1.csv", content: "article_id,source_id,title,published,summary\nA1,x,CSV title,,CSV summary\n" },
      {
        name: "corpus.json",
        content: JSON.stringify([{ id: "A1", ninjs: { headlines: [{ role: "main", value: "Corpus title" }], descriptions: [{ role: "summary", value: "Corpus summary" }] } }]),
      },
      { name: "article_fulltext.json", content: JSON.stringify({ A1: { text: "Full text here" }, A2: "Plain string text" }) },
    ]);
    assert.equal(ctx.articles.get("A1")?.title, "Corpus title");
    assert.equal(ctx.fulltext.get("A1"), "Full text here");
    assert.equal(ctx.fulltext.get("A2"), "Plain string text");
    assert.deepEqual(ctx.clusters, [{ story: "S", article_ids: ["A1"] }]);
  });

  it("builds one aggregation SQL query per run over current artifacts", () => {
    const sql = sqlForRun(379);
    assert.match(sql, /FROM artifacts/);
    assert.match(sql, /run_id=379/);
    assert.match(sql, /status='current'/);
    assert.match(sql, /clusters\.json/);
    assert.throws(() => sqlForRun(Number.NaN));
  });
});

describe("collectCitedIds", () => {
  it("collects cited ids in first-appearance order across both outputs, deduped", () => {
    const ids = collectCitedIds([
      {
        stories: {
          S1: {
            claims: [
              { supported_by: ["A2", "A1"], differs: [{ article_id: "A3" }] },
              { supported_by: ["A1"] },
            ],
          },
        },
        input: JSON.stringify([{ ids: ["A9"] }]),
      },
      { results: [{ article_ids: ["A3", "A7"], sources: [{ article_id: "A8" }] }] },
    ]);
    assert.deepEqual(ids, ["A2", "A1", "A3", "A7", "A8"]);
  });
});

describe("createRunContextCache", () => {
  it("fetches each run once, including failures", () => {
    let calls = 0;
    const load = createRunContextCache((run: number) => {
      calls++;
      if (run === 404) throw new Error("clone down");
      return { clusters: [], articles: new Map(), fulltext: new Map() } satisfies RunContext;
    });
    load(379);
    load(379);
    load(404);
    load(404);
    assert.equal(calls, 2);
    assert.equal(load(404), undefined);
  });
});

describe("buildPairs with run context", () => {
  const selectClusters = [clusterInfo("Picked story one", 3), clusterInfo("Picked story two", 2), clusterInfo("Left out largest", 9), clusterInfo("Left out smaller", 1)];
  const fakeCtx = (over: Partial<RunContext> = {}): RunContext => ({
    clusters: selectClusters,
    articles: new Map(),
    fulltext: new Map(),
    ...over,
  });

  it("renders select picks with clone cluster story and count, and lists not-picked clusters in context", () => {
    const artifact = { must_know: [{ cluster_index: 0, article_ids: ["A1"] }], should_know: [], not_covered_blurb: "blurb" };
    const reference = { must_know: [], should_know: [{ cluster_index: 1, article_ids: ["A2"] }], not_covered_blurb: "blurb" };
    const { pairs } = buildPairs(
      [{ source: "replay-sel.json", data: [row({ mode: "select", run: 379, artifact, reference })] }],
      { loadRunContext: () => fakeCtx() },
    );
    const pair = pairs[0]!;
    assert.match(pair.a + pair.b, /cluster 0 "Picked story one" \(3 articles\)/);
    assert.match(pair.a + pair.b, /cluster 1 "Picked story two" \(2 articles\)/);
    assert.match(pair.context, /not picked/);
    assert.match(pair.context, /Left out largest.*9 articles/);
    assert.doesNotMatch(pair.context, /cluster 0 "Picked story one"/);
    assert.doesNotMatch(pair.context, /cluster 1 "Picked story two"/);
  });

  it("limits the not-picked list to the 40 largest unpicked clusters", () => {
    const clusters = Array.from({ length: 50 }, (_, i) => clusterInfo(`Story ${i}`, 50 - i));
    const artifact = { must_know: [{ cluster_index: 0, article_ids: ["A1"] }], should_know: [], not_covered_blurb: "" };
    const { pairs } = buildPairs(
      [{ source: "replay-sel.json", data: [row({ mode: "select", run: 379, artifact, reference: artifact })] }],
      { loadRunContext: () => fakeCtx({ clusters }) },
    );
    const lines = (pairs[0]?.context ?? "").split("\n").filter((l) => /^- cluster \d+/.test(l));
    assert.equal(lines.length, 40);
    assert.match(lines[0] ?? "", /Story 1/);
    assert.doesNotMatch(pairs[0]?.context ?? "", /Story 49/);
  });

  it("falls back to clone cluster stories for cluster outputs missing labels", () => {
    const artifact = { clusters: [{ article_ids: ["A1", "A2"] }] };
    const { pairs } = buildPairs(
      [{ source: "replay-clu.json", data: [row({ mode: "cluster", run: 379, artifact, reference: artifact })] }],
      { loadRunContext: () => fakeCtx({ clusters: [clusterInfo("Clone story", 2)] }) },
    );
    assert.match(pairs[0]?.a ?? "", /Clone story.*2 articles/);
  });

  it("puts cited sources with truncated summary and full text into attribute context under Sources", () => {
    const longSummary = "s".repeat(700);
    const longFull = "f".repeat(2000);
    const artifact = {
      input: JSON.stringify([{ key: "S1", headline: "H", ids: ["A1"], claims: [] }]),
      stories: { S1: { complete: true, unverified: [], stale: [], claims: [{ field: "headline", text: "H claim", supported_by: ["A1"], differs: [] }] } },
    };
    const ctx = fakeCtx({
      articles: new Map([["A1", { title: "The Title", summary: longSummary }]]),
      fulltext: new Map([["A1", longFull]]),
    });
    const { pairs } = buildPairs(
      [{ source: "replay-att.json", data: [row({ mode: "attribute", run: 378, artifact, reference: artifact })] }],
      { loadRunContext: () => ctx },
    );
    const context = pairs[0]?.context ?? "";
    assert.match(context, /^Sources/m);
    assert.match(context, /A1 — The Title/);
    assert.ok(context.includes("s".repeat(600)));
    assert.ok(!context.includes("s".repeat(601)));
    assert.ok(context.includes("f".repeat(1500)));
    assert.ok(!context.includes("f".repeat(1501)));
  });

  it("keeps a pair under 25000 characters by truncating the source list last", () => {
    const ids = Array.from({ length: 30 }, (_, i) => `A${i + 1}`);
    const artifact = {
      stories: {
        S1: {
          complete: true,
          unverified: [],
          stale: [],
          claims: ids.slice(0, 15).map((id) => ({ field: "summary", text: `claim ${id}`, supported_by: [id], differs: [] })),
        },
      },
    };
    const reference = {
      stories: {
        S1: {
          complete: true,
          unverified: [],
          stale: [],
          claims: ids.map((id) => ({ field: "summary", text: `claim ${id}`, supported_by: [id], differs: [] })),
        },
      },
    };
    const ctx = fakeCtx({
      articles: new Map(ids.map((id) => [id, { title: `Title ${id}`, summary: "x".repeat(500) }])),
      fulltext: new Map(ids.map((id) => [id, "y".repeat(1400)])),
    });
    const { pairs } = buildPairs(
      [{ source: "replay-att.json", data: [row({ mode: "attribute", run: 378, artifact, reference })] }],
      { loadRunContext: () => ctx },
    );
    const pair = pairs[0]!;
    assert.ok(pair.a.length + pair.b.length + pair.context.length <= 25000, `total ${pair.a.length + pair.b.length + pair.context.length}`);
    assert.match(pair.context, /source list truncated/);
    assert.match(pair.context, /A1 — Title A1/);
  });

  it("adds coherence sources from claims supported_by only", () => {
    const artifact = {
      results: [
        {
          story_id: "S1",
          headline: "H",
          pass: true,
          reason: "ok",
          claims: [{ field: "headline", text: "t", supported_by: ["A5"] }],
        },
      ],
    };
    const ctx = fakeCtx({
      articles: new Map([
        ["A5", { title: "Cited title", summary: "Cited summary" }],
        ["A6", { title: "Uncited title", summary: "Uncited summary" }],
      ]),
    });
    const { pairs } = buildPairs(
      [{ source: "replay-coh.json", data: [row({ mode: "coherence", run: 378, artifact, reference: artifact })] }],
      { loadRunContext: () => ctx },
    );
    assert.match(pairs[0]?.context ?? "", /Cited title/);
    assert.doesNotMatch(pairs[0]?.context ?? "", /Uncited title/);
  });
});

describe("per-story splitting", () => {
  const articlesFor = (...ids: string[]) =>
    new Map(ids.map((id) => [id, { title: `Title ${id}`, summary: `Summary ${id}` }]));

  it("splits attribute into one pair per story, matching sides by headline, absent side rendered, sources scoped per story", () => {
    const claim = (text: string, by: string) => ({ field: "headline", text, supported_by: [by], differs: [] });
    const artifact = {
      input: JSON.stringify([
        { key: "S1", headline: "Alpha story", ids: ["A1"], claims: [{ field: "headline", text: "alpha claim", supported_by: ["A1"] }] },
        { key: "S2", headline: "Beta story", ids: ["A2"], claims: [{ field: "headline", text: "beta claim", supported_by: ["A2"] }] },
      ]),
      stories: {
        S1: { complete: true, unverified: [], stale: [], claims: [claim("alpha claim new", "A1")] },
        S2: { complete: true, unverified: [], stale: [], claims: [claim("beta claim new", "A2")] },
      },
    };
    const reference = {
      input: JSON.stringify([
        { key: "A1|alpha story", headline: "Alpha story", ids: ["A1"], claims: [{ field: "headline", text: "alpha claim", supported_by: ["A1"] }] },
        { key: "A3|gamma story", headline: "Gamma story", ids: ["A3"], claims: [{ field: "headline", text: "gamma claim", supported_by: ["A3"] }] },
      ]),
      stories: {
        "A1|alpha story": { complete: true, unverified: [], stale: [], claims: [claim("alpha claim prod", "A1")] },
        "A3|gamma story": { complete: true, unverified: [], stale: [], claims: [claim("gamma claim prod", "A3")] },
      },
    };
    const ctx: RunContext = {
      clusters: [],
      articles: articlesFor("A1", "A2", "A3"),
      fulltext: new Map(),
    };
    const { pairs } = buildPairs(
      [{ source: "replay-att.json", data: [row({ mode: "attribute", run: 378, artifact, reference })] }],
      { loadRunContext: () => ctx },
    );
    assert.deepEqual(
      pairs.map((p) => p.id),
      ["attribute-378-S1-0", "attribute-378-S2-0", "attribute-378-S3-0"],
    );
    const [s1, s2, s3] = pairs;
    assert.match(s1!.a + s1!.b, /alpha claim new/);
    assert.match(s1!.a + s1!.b, /alpha claim prod/);
    assert.match(s1?.context ?? "", /Title A1/);
    assert.doesNotMatch(s1?.context ?? "", /Title A2/);
    assert.match(s2!.a + s2!.b, /beta claim new/);
    assert.ok([s2?.a, s2?.b].includes("(story absent)"));
    assert.match(s2?.context ?? "", /Title A2/);
    assert.match(s3!.a + s3!.b, /gamma claim prod/);
    assert.ok([s3?.a, s3?.b].includes("(story absent)"));
    assert.match(s3?.context ?? "", /Title A3/);
  });

  it("splits coherence by story_id with a missing side rendered absent", () => {
    const result = (id: string, headline: string, by: string) => ({
      story_id: id,
      headline,
      article_ids: [by],
      pass: true,
      reason: "ok",
      claims: [{ field: "headline", text: `${headline} claim`, supported_by: [by] }],
    });
    const artifact = { results: [result("S1", "Alpha", "A1"), result("S2", "Beta", "A2")] };
    const reference = { results: [result("S1", "Alpha", "A1"), result("S3", "Gamma", "A3")] };
    const ctx: RunContext = { clusters: [], articles: articlesFor("A1", "A2", "A3"), fulltext: new Map() };
    const { pairs } = buildPairs(
      [{ source: "replay-coh.json", data: [row({ mode: "coherence", run: 378, artifact, reference })] }],
      { loadRunContext: () => ctx },
    );
    assert.deepEqual(
      pairs.map((p) => p.id),
      ["coherence-378-S1-0", "coherence-378-S2-0", "coherence-378-S3-0"],
    );
    assert.match(pairs[1]!.a + pairs[1]!.b, /S2 PASS/);
    assert.ok([pairs[1]!.a, pairs[1]!.b].includes("(story absent)"));
    assert.match(pairs[1]?.context ?? "", /Title A2/);
    assert.doesNotMatch(pairs[1]?.context ?? "", /Title A1/);
  });

  it("splits repair by story_id, keeping before/after per story and per-story sources", () => {
    const requests = [
      { story_id: "S1", article_ids: ["A1"], failed_fields: ["headline"], reason: "bad number", fields: { headline: "Old headline fifty", summary: "s", why_it_matters: "" } },
      { story_id: "S2", article_ids: ["A2"], failed_fields: ["summary"], reason: "bad summary", fields: { headline: "h2", summary: "Old summary", why_it_matters: "" } },
    ];
    const artifact = {
      input: JSON.stringify(requests),
      results: [{ story_id: "S1", action: "corrected", headline: "New headline twelve" }],
    };
    const reference = {
      input: JSON.stringify(requests),
      results: [
        { story_id: "S1", action: "corrected", headline: "Prod headline twelve" },
        { story_id: "S2", action: "deleted_unsupported", summary: "Prod fixed summary" },
      ],
    };
    const ctx: RunContext = { clusters: [], articles: articlesFor("A1", "A2"), fulltext: new Map() };
    const { pairs } = buildPairs(
      [{ source: "replay-rep.json", data: [row({ mode: "repair", run: 378, artifact, reference })] }],
      { loadRunContext: () => ctx },
    );
    assert.deepEqual(
      pairs.map((p) => p.id),
      ["repair-378-S1-0", "repair-378-S2-0"],
    );
    assert.match(pairs[0]!.a ?? "", /before: Old headline fifty/);
    assert.match(pairs[0]!.a + pairs[0]!.b, /New headline twelve/);
    assert.match(pairs[0]!.a + pairs[0]!.b, /Prod headline twelve/);
    assert.match(pairs[0]?.context ?? "", /Title A1/);
    assert.doesNotMatch(pairs[0]?.context ?? "", /Title A2/);
    assert.ok([pairs[1]!.a, pairs[1]!.b].includes("(story absent)"));
    assert.match(pairs[1]!.a + pairs[1]!.b, /Prod fixed summary/);
    assert.match(pairs[1]?.context ?? "", /Title A2/);
  });

  it("splits write by story_id from draft.story, scoping sources to that story's plan and context ids", () => {
    const artifact = {
      stories: [
        {
          story_id: "S4",
          draft: {
            plan: { index: 3, tier: "should_know", storyIds: ["A1", "A73"], contextIds: ["A1", "A73"], clusterIndex: 0 },
            story: { headline: "New headline four", summary: "New summary four.", sources: [{ article_id: "A1" }] },
          },
        },
        {
          story_id: "S11",
          draft: {
            plan: { storyIds: ["A31"], clusterIndex: 23 },
            story: { headline: "New headline eleven", summary: "New summary eleven.", sources: [{ article_id: "A31" }] },
          },
        },
      ],
    };
    const reference = {
      stories: [
        {
          story_id: "S4",
          draft: {
            plan: { storyIds: ["A1", "A73"], clusterIndex: 0 },
            story: { headline: "Prod headline four", summary: "Prod summary four.", why_it_matters: "Prod why four.", sources: [{ article_id: "A73" }] },
          },
        },
        {
          story_id: "S99",
          draft: {
            plan: { storyIds: ["A99"] },
            story: { headline: "Prod headline ninety-nine", summary: "Prod summary ninety-nine.", sources: [{ article_id: "A99" }] },
          },
        },
      ],
    };
    const context = {
      S4: { article_ids: ["A1", "A73"] },
      S11: { article_ids: ["A31"] },
      S99: { article_ids: ["A99"] },
    };
    const ctx: RunContext = { clusters: [], articles: articlesFor("A1", "A73", "A31", "A99", "A2"), fulltext: new Map() };
    const { pairs } = buildPairs(
      [{ source: "replay-wri.json", data: [row({ mode: "write", run: 352, artifact, reference, context })] }],
      { loadRunContext: () => ctx },
    );
    assert.deepEqual(
      pairs.map((p) => p.id),
      ["write-352-S4-0", "write-352-S11-0", "write-352-S99-0"],
    );
    const [s4, s11, s99] = pairs;
    assert.match(s4!.a + s4!.b, /New headline four/);
    assert.match(s4!.a + s4!.b, /Prod headline four/);
    assert.match(s4!.a + s4!.b, /Prod why four\./);
    assert.doesNotMatch(s4!.a + s4!.b, /storyIds|clusterIndex|contextIds/);
    assert.match(s4?.context ?? "", /^Sources/m);
    assert.match(s4?.context ?? "", /Title A1/);
    assert.match(s4?.context ?? "", /Title A73/);
    assert.doesNotMatch(s4?.context ?? "", /Title A31|Title A2|S11/);
    assert.ok([s11?.a, s11?.b].includes("(story absent)"));
    assert.match(s11!.a + s11!.b, /New headline eleven/);
    assert.match(s11?.context ?? "", /Title A31/);
    assert.doesNotMatch(s11?.context ?? "", /Title A1(?!1)/);
    assert.ok([s99?.a, s99?.b].includes("(story absent)"));
    assert.match(s99!.a + s99!.b, /Prod headline ninety-nine/);
    assert.match(s99?.context ?? "", /Title A99/);
  });

  it("cites write sources from plan storyIds and story sources when the row carries no context mapping", () => {
    const artifact = {
      stories: [
        {
          story_id: "S5",
          draft: {
            plan: { storyIds: ["A5"] },
            story: { headline: "H five", summary: "Summary five.", sources: [{ article_id: "A6" }] },
          },
        },
      ],
    };
    const ctx: RunContext = { clusters: [], articles: articlesFor("A5", "A6", "A7"), fulltext: new Map() };
    const { pairs } = buildPairs(
      [{ source: "replay-wri.json", data: [row({ mode: "write", run: 352, artifact, reference: artifact })] }],
      { loadRunContext: () => ctx },
    );
    assert.equal(pairs.length, 1);
    assert.match(pairs[0]?.context ?? "", /Title A5/);
    assert.match(pairs[0]?.context ?? "", /Title A6/);
    assert.doesNotMatch(pairs[0]?.context ?? "", /Title A7/);
  });

  it("splits threads by thread_id, renders an absent side as (thread absent), and scopes sources to cited ids", () => {
    const installment = (thread_id: number, fact: string, sources: string[], cited_ids: string[]) => ({
      thread_id,
      whats_new: [{ fact, sources }],
      resolved: [],
      new_questions: [`Question for ${thread_id}?`],
      still_open: [],
      cited_ids,
    });
    const art = [installment(1226, "New fact for thread 1226.", ["A44"], ["A44", "A99"]), installment(1317, "New fact only thread.", ["A31"], ["A31"])];
    const ref = [installment(1226, "Prod fact for thread 1226.", ["A44"], ["A44", "A99"]), installment(1281, "Prod only thread fact.", ["A73"], ["A73"])];
    const ctx: RunContext = { clusters: [], articles: articlesFor("A44", "A99", "A31", "A73", "A2"), fulltext: new Map() };
    const { pairs } = buildPairs(
      [{ source: "replay-thr.json", data: [row({ mode: "threads", run: 352, artifact: art, reference: ref })] }],
      { loadRunContext: () => ctx },
    );
    assert.deepEqual(
      pairs.map((p) => p.id),
      ["threads-352-1226-0", "threads-352-1317-0", "threads-352-1281-0"],
    );
    const [t1226, t1317, t1281] = pairs;
    assert.match(t1226!.a + t1226!.b, /New fact for thread 1226\./);
    assert.match(t1226!.a + t1226!.b, /Prod fact for thread 1226\./);
    assert.match(t1226!.a + t1226!.b, /thread 1226:/);
    assert.match(t1226?.context ?? "", /Title A44/);
    assert.match(t1226?.context ?? "", /Title A99/);
    assert.doesNotMatch(t1226?.context ?? "", /Title A31|Title A2/);
    assert.ok([t1317?.a, t1317?.b].includes("(thread absent)"));
    assert.match(t1317!.a + t1317!.b, /New fact only thread\./);
    assert.match(t1317?.context ?? "", /Title A31/);
    assert.doesNotMatch(t1317?.context ?? "", /Title A44/);
    assert.ok([t1281?.a, t1281?.b].includes("(thread absent)"));
    assert.match(t1281!.a + t1281!.b, /Prod only thread fact\./);
    assert.match(t1281?.context ?? "", /Title A73/);
  });

  it("keeps select as one pair per run", () => {
    const { pairs } = buildPairs([
      { source: "replay-sel.json", data: [row({ mode: "select", run: 379, artifact: selectArtifact, reference: selectArtifact })] },
    ]);
    assert.equal(pairs.length, 1);
    assert.match(pairs[0]?.id ?? "", /^select-379-/);
  });
});

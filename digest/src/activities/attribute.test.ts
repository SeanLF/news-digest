import { initMessage } from "../runner/fake-init.ts";
import type { Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, it } from "vitest";
import type { SdkQuery } from "../runner/run-stage.ts";
import { ArtifactStore, type Pointer } from "../store/artifacts.ts";
import { articleIndexFor, corpusJsonFor, freshDb } from "../store/test-db.ts";
import { attributeActivity, quoteFound, type AttributionDoc } from "./attribute.ts";

const AGENTS = new URL("../../agents/", import.meta.url).pathname;
type Verdict = { claim: string; verdict: "states" | "differs" | "silent"; quote?: string };

function replying(...replies: Record<string, Verdict[]>[]) {
  const prompts: string[] = [];
  const options: Options[] = [];
  const q = (({ prompt, options: o }: { prompt: string; options?: Options }) => {
    prompts.push(prompt);
    if (o) options.push(o);
    const reply = replies[Math.min(prompts.length - 1, replies.length - 1)] ?? {};
    const structured = { articles: Object.entries(reply).map(([article_id, verdicts]) => ({ article_id, verdicts })) };
    return (function* () {
      yield initMessage(o);
      yield {
        type: "result",
        subtype: "success",
        result: JSON.stringify(structured),
        structured_output: structured,
        total_cost_usd: 0.02,
        usage: {},
        duration_ms: 5,
        is_error: false,
        num_turns: 1,
        session_id: "s",
      } as unknown as SDKMessage;
    })();
  }) as unknown as SdkQuery;
  return { q, prompts, options };
}

async function setup(
  claims: unknown[],
  resolution: unknown[] = [],
  corpusOnly = false,
  verdict: Record<string, unknown> = { pass: true },
) {
  const store = new ArtifactStore(await freshDb([300]));
  const csv =
    "article_id,source_id,title,published,summary\nA1,bbc,Pope in Paris,2026-09-26T19:48:00+00:00,An estimated 700&#x27;000 gathered\nA2,f24,Mass in Paris,2026-09-26T20:28:00+00:00,Pope Leo XIV celebrates Mass in front of 800000 people\nA3,aj,Olive tree,2026-09-26T10:00:00+00:00,Mamdani plants a tree\n";
  if (corpusOnly)
    await store.put(
      300,
      "corpus.json",
      corpusJsonFor({
        A1: {
          url: "https://example.org/A1",
          source_id: "bbc",
          title: "Pope in Paris",
          summary: "An estimated 700&#x27;000 gathered",
          published: "2026-09-26T19:48:00+00:00",
        },
        A2: {
          url: "https://example.org/A2",
          source_id: "f24",
          title: "Mass in Paris",
          summary: "Pope Leo XIV celebrates Mass in front of 800000 people",
          published: "2026-09-26T20:28:00+00:00",
        },
        A3: {
          url: "https://example.org/A3",
          source_id: "aj",
          title: "Olive tree",
          summary: "Mamdani plants a tree",
          published: "2026-09-26T10:00:00+00:00",
        },
      }),
    );
  else {
    await store.put(300, "articles_1.csv", csv);
    await store.put(300, "article_index.json", articleIndexFor(csv));
  }
  await store.put(
    300,
    "article_fulltext.json",
    JSON.stringify({
      A2: { text: "Pope Leo XIV celebrated Mass on the Place de la Concorde before 800,000 people, the Vatican said." },
    }),
  );
  const story = {
    headline: "Pope draws 800,000",
    summary: "S",
    why_it_matters: "W",
    sources: [{ article_id: "A1" }, { article_id: "A2" }, { article_id: "A3" }],
  };
  const drafts: Pointer[] = [
    await store.put(
      300,
      "draft_s00.json",
      JSON.stringify({ plan: { index: 0, tier: "must_know", storyIds: ["A1"], contextIds: ["A1"] }, story }),
    ),
  ];
  const report = await store.put(
    300,
    "coherence_report.json",
    JSON.stringify({
      results: [
        { story_id: "S1", headline: story.headline, article_ids: ["A1", "A2", "A3"], reason: "ok", claims, ...verdict },
      ],
    }),
  );
  const repair = await store.put(300, "repair_resolution.json", JSON.stringify({ input: "x", results: resolution }));
  return { store, drafts, report, repair };
}
const CLAIMS = [
  { field: "summary", text: "800,000 at the Mass", supported_by: ["A2"] },
  { field: "summary", text: "Place de la Concorde", supported_by: [] },
];
const doc = async (store: ArtifactStore, p: Pointer) => JSON.parse(await store.get(p)) as AttributionDoc;

describe("quoteFound", () => {
  it("finds a quote through entities, curly quotes, dashes, spacing and case", () => {
    expect(quoteFound("an estimated 700'000", "An estimated 700&#x27;000\n gathered")).toBe(true);
    expect(quoteFound("“moral cowards” — he said", 'He called them "moral cowards" - he said.')).toBe(true);
    expect(quoteFound("800,000 people", "before 700,000 people")).toBe(false);
    expect(quoteFound("  ", "anything")).toBe(false);
  });
});

describe("attribute activity", () => {
  it("asks every article about every claim and keeps only answers whose quote is in the article", async () => {
    const { store, drafts, report, repair } = await setup(CLAIMS);
    const { q, prompts, options } = replying({
      A1: [
        { claim: "C1", verdict: "differs", quote: "An estimated 700'000 gathered" },
        { claim: "C2", verdict: "silent" },
      ],
      A2: [
        { claim: "C1", verdict: "states", quote: "before 800,000 people" },
        { claim: "C2: Place de la Concorde", verdict: "states", quote: "on the Place de la Concorde" },
      ],
      A3: [
        { claim: "C1", verdict: "states", quote: "a quote the article does not hold" },
        { claim: "C2", verdict: "silent" },
      ],
    });
    const p = await attributeActivity({ store, agentsDir: AGENTS, query: q })(300, drafts, report, repair);
    const [entry] = Object.values((await doc(store, p)).stories);
    expect(entry?.complete).toBe(true);
    expect(entry?.unverified).toEqual(["A3"]);
    expect(entry?.stale).toEqual([]);
    expect(entry?.claims).toEqual([
      {
        field: "summary",
        text: "800,000 at the Mass",
        supported_by: ["A2"],
        differs: [{ article_id: "A1", quote: "An estimated 700'000 gathered", published: "2026-09-26T19:48:00+00:00" }],
      },
      { field: "summary", text: "Place de la Concorde", supported_by: ["A2"], differs: [] },
    ]);
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain("C2: Place de la Concorde");
    expect(prompts[0]).toContain(
      "### A2\nMass in Paris\nPope Leo XIV celebrates Mass in front of 800000 people\n\nPope Leo XIV celebrated Mass",
    );
    expect(prompts[0]).toContain("### A3\nOlive tree\nMamdani plants a tree");
    expect(options[0]?.tools).toEqual([]);
  });
  it("reads the feed text and the full text of a run that has only corpus.json", async () => {
    const { store, drafts, report, repair } = await setup(CLAIMS, [], true);
    const { q, prompts } = replying({});
    await attributeActivity({ store, agentsDir: AGENTS, query: q })(300, drafts, report, repair);
    expect(prompts[0]).toContain(
      "### A2\nMass in Paris\nPope Leo XIV celebrates Mass in front of 800000 people\n\nPope Leo XIV celebrated Mass",
    );
  });
  it("shows an article's own feed title and summary beside its full text, so a bot wall stored as the text still carries what the article is about", async () => {
    const { store, drafts, report, repair } = await setup(CLAIMS);
    await store.replace(
      300,
      "article_fulltext.json",
      JSON.stringify({ A2: { text: "JavaScript is disabled in your browser. Please enable JavaScript to proceed." } }),
    );
    const { q, prompts } = replying({});
    await attributeActivity({ store, agentsDir: AGENTS, query: q })(300, drafts, report, repair);
    expect(prompts[0]).toContain(
      "### A2\nMass in Paris\nPope Leo XIV celebrates Mass in front of 800000 people\n\nJavaScript is disabled",
    );
  });
  it("calls a claim stale when an article giving a different figure is newer than every article stating it", async () => {
    const { store, drafts, report, repair } = await setup(CLAIMS);
    await store.replace(
      300,
      "articles_1.csv",
      "article_id,source_id,title,published,summary\nA1,bbc,Pope in Paris,2026-09-26T21:48:00+00:00,An estimated 700&#x27;000 gathered\nA2,f24,Mass in Paris,2026-09-26T20:28:00+00:00,Pope Leo XIV celebrates Mass in front of 800000 people\nA3,aj,Olive tree,2026-09-26T10:00:00+00:00,Mamdani plants a tree\n",
    );
    const { q } = replying({
      A1: [{ claim: "C1", verdict: "differs", quote: "An estimated 700'000 gathered" }],
      A2: [{ claim: "C1", verdict: "states", quote: "in front of 800000 people" }],
    });
    const p = await attributeActivity({ store, agentsDir: AGENTS, query: q })(300, drafts, report, repair);
    expect(Object.values((await doc(store, p)).stories)[0]?.stale).toEqual([
      { field: "summary", text: "800,000 at the Mass", article_id: "A1", published: "2026-09-26T21:48:00+00:00" },
    ]);
  });
  it("asks again for a pair left unanswered, and marks the story incomplete if it stays unanswered", async () => {
    const { store, drafts, report, repair } = await setup(CLAIMS);
    const partial = {
      A1: [{ claim: "C1", verdict: "silent" as const }],
      A2: [
        { claim: "C1", verdict: "silent" as const },
        { claim: "C2", verdict: "silent" as const },
      ],
    };
    const { q, prompts } = replying(partial, partial);
    const p = await attributeActivity({ store, agentsDir: AGENTS, query: q })(300, drafts, report, repair);
    expect(prompts).toHaveLength(2);
    expect(Object.values((await doc(store, p)).stories)[0]?.complete).toBe(false);
  });
  it("attributes a repaired story's recheck claims too, and reuses its result for the same input", async () => {
    const fixed = [{ field: "summary", text: "the fixed specific", supported_by: ["A1"] }];
    const { store, drafts, report, repair } = await setup(
      CLAIMS,
      [
        {
          story_id: "S1",
          article_ids: ["A1", "A2", "A3"],
          status: "repaired",
          recheck_pass: true,
          patched_fields: { summary: "F" },
          claims: fixed,
        },
      ],
      false,
      { pass: false, failed_fields: ["summary"] },
    );
    const { q, prompts } = replying({});
    const run = attributeActivity({ store, agentsDir: AGENTS, query: q });
    const p = await run(300, drafts, report, repair);
    expect(prompts[0]).toContain("C3: the fixed specific");
    expect(await run(300, drafts, report, repair)).toEqual(p);
    expect(prompts).toHaveLength(2);
  });
  it("marks a story whose call fails incomplete and keeps going, rather than failing every story", async () => {
    const { store, drafts, report, repair } = await setup(CLAIMS);
    const q = (() => {
      throw new Error("budget exceeded");
    }) as unknown as SdkQuery;
    const p = await attributeActivity({ store, agentsDir: AGENTS, query: q })(300, drafts, report, repair);
    expect(Object.values((await doc(store, p)).stories)).toEqual([
      { complete: false, unverified: [], stale: [], claims: [] },
    ]);
  });
  it("asks nothing for a story with no claims", async () => {
    const { store, drafts, report, repair } = await setup([]);
    const { q, prompts } = replying({});
    const p = await attributeActivity({ store, agentsDir: AGENTS, query: q })(300, drafts, report, repair);
    expect(prompts).toHaveLength(0);
    expect((await doc(store, p)).stories).toEqual({});
  });
});

describe("attribute reuse", () => {
  const states = { A2: [{ claim: "C1", verdict: "states" as const, quote: "before 800,000 people" }] };
  it("the same claims and articles reuse the stored attribution without calling the model", async () => {
    const { store, drafts, report, repair } = await setup(CLAIMS);
    const { q, prompts } = replying(states);
    const run = attributeActivity({ store, agentsDir: AGENTS, query: q });
    const p = await run(300, drafts, report, repair);
    expect(await store.inputKeyOf(300, "attribution.json")).toMatch(/^[0-9a-f]{64}$/);
    expect(await run(300, drafts, report, repair)).toEqual(p);
    const calls = prompts.length;
    expect(calls).toBeGreaterThan(0);
    await run(300, drafts, report, repair);
    expect(prompts).toHaveLength(calls);
  });
  it("a changed article text runs the model again and quarantines the old attribution", async () => {
    const { store, drafts, report, repair } = await setup(CLAIMS);
    const { q, prompts } = replying(states);
    const run = attributeActivity({ store, agentsDir: AGENTS, query: q });
    await run(300, drafts, report, repair);
    const before = prompts.length;
    await store.replace(300, "article_fulltext.json", JSON.stringify({ A2: { text: "A different body." } }));
    await run(300, drafts, report, repair);
    expect(prompts.length).toBeGreaterThan(before);
    expect(await store.statuses(300, "attribution.json")).toEqual(["quarantined", "current"]);
  });
  it("an attribution stored before input keys existed is reused when its claims are the same", async () => {
    const first = await setup(CLAIMS);
    await attributeActivity({ store: first.store, agentsDir: AGENTS, query: replying(states).q })(
      300,
      first.drafts,
      first.report,
      first.repair,
    );
    const text = await first.store.content(300, "attribution.json");
    const second = await setup(CLAIMS);
    const old = await second.store.put(300, "attribution.json", text);
    const { q, prompts } = replying(states);
    expect(
      await attributeActivity({ store: second.store, agentsDir: AGENTS, query: q })(
        300,
        second.drafts,
        second.report,
        second.repair,
      ),
    ).toEqual(old);
    expect(prompts).toHaveLength(0);
  });
});

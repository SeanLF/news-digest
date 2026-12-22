import { describe, expect, it } from "vitest";
import { loadAssets } from "../render/render.ts";
import { ArtifactStore, type Pointer } from "../store/artifacts.ts";
import { openDb } from "../store/db.ts";
import { corpusJsonFor, freshDb } from "../store/test-db.ts";
import { EMAIL_OUTPUT, MARKDOWN_OUTPUT, RENDER_CONTEXT, renderActivity, WEB_OUTPUT } from "./render.ts";

const REPO = new URL("../../../", import.meta.url).pathname;
const assets = loadAssets({ templates: `${REPO}digest/templates`, design: `${REPO}design` });
const env = {
  digestName: "Digest",
  digestDomain: "news.example",
  archiveUrl: "https://news.example",
  authorName: "Sean",
  authorUrl: "https://author.example",
};
const stub = (runId: number, name: string): Pointer => ({ runId, name, sha256: "0".repeat(64) });

async function setup() {
  const dbUrl = await freshDb([300]);
  await openDb(dbUrl).exec(
    "INSERT INTO issues (issue_date, revision, html) VALUES ('2026-09-16', 1, ''), ('2026-09-16', 2, ''), ('2026-09-17', 1, '')",
  );
  const store = new ArtifactStore(dbUrl);
  const selections = await store.put(
    300,
    "selections.json",
    JSON.stringify({
      must_know: [
        {
          headline: "Russia votes",
          summary: "Voting began.",
          why_it_matters: "It matters.",
          cluster_id: "duma",
          sources: [{ article_id: "A1" }],
        },
      ],
      should_know: [{ headline: "Yen falls", summary: "The yen fell.", sources: [{ article_id: "A2" }] }],
      preheader: "Russia votes",
    }),
  );
  await store.put(
    300,
    "corpus.json",
    corpusJsonFor({
      A1: { url: "https://news.google.com/rss/articles/X", source_id: "reuters", title: "Russia votes" },
      A2: { url: "https://www.bbc.co.uk/news/yen", source_id: "bbc", title: "Yen falls" },
    }),
  );
  await store.put(
    300,
    "sources.csv",
    "id,name,bias,factuality,perspective\nreuters,Reuters,center,high,wire_service\nbbc,BBC,center,high,international\n",
  );
  let clock = new Date("2026-09-18T10:42:40Z");
  const activity = renderActivity({ store, dbUrl, assets, env, now: () => clock });
  return { store, selections, activity, tick: () => (clock = new Date("2026-09-18T11:59:00Z")) };
}

describe("render activity", () => {
  it("fails without retry, naming the source, when an article's source is not in the run's sources.csv", async () => {
    const { store, selections, activity } = await setup();
    await store.replace(300, "sources.csv", "id,name,bias,factuality,perspective\nbbc,BBC,center,high,international\n");
    await expect(
      activity(300, selections, stub(300, "thread_context.json"), stub(300, "gnews_links.json")),
    ).rejects.toThrow(/source reuters/);
  });
  it("renders the web issue and the email into the store, with no thread context or decoded links when those stages have not run", async () => {
    const { store, selections, activity } = await setup();
    const out = await activity(300, selections, stub(300, "thread_context.json"), stub(300, "gnews_links.json"));
    expect(out.html.name).toBe(WEB_OUTPUT);
    expect(out.email.name).toBe(EMAIL_OUTPUT);
    const web = await store.get(out.html);
    expect(web).toContain("No. 3<br/>Filed 10:42 UTC");
    expect(web).toContain('<a href="https://news.google.com/rss/articles/X">Russia votes');
    expect(web).not.toContain("Ongoing");
    expect(await store.get(out.email)).toContain("View in browser");
  });
  it("links a thread day to its thread and keeps the writer's summary as the body, and takes decoded links", async () => {
    const { store, selections, activity } = await setup();
    const threads = await store.put(
      300,
      "thread_context.json",
      JSON.stringify({
        duma: { thread_id: 889, day: 2, delta: "Polls opened.", url: "https://news.example/thread/889" },
      }),
    );
    const gnews = await store.put(
      300,
      "gnews_links.json",
      JSON.stringify({ "https://news.google.com/rss/articles/X": "https://www.reuters.com/world/russia-votes" }),
    );
    const web = await store.get((await activity(300, selections, threads, gnews)).html);
    expect(web).toContain('<a href="https://news.example/thread/889"');
    expect(web).not.toContain("Polls opened.");
    expect(web).toContain("Voting began.");
    expect(await store.get((await store.find(300, EMAIL_OUTPUT))!)).not.toContain("Polls opened.");
    expect(web).toContain('<a href="https://www.reuters.com/world/russia-votes">Russia votes');
    const md = await store.get((await store.find(300, MARKDOWN_OUTPUT))!);
    expect(md).toContain("### Russia votes");
    expect(md).toContain("[Ongoing · day 2 ↗](https://news.example/thread/889)");
    expect(md).not.toContain("Polls opened.");
    expect(md).toContain("Voting began.");
    expect(md).toContain("[Russia votes](https://www.reuters.com/world/russia-votes)");
  });
  it("is idempotent on its output: a retry renders at the first attempt's time and returns the same pointers", async () => {
    const { store, selections, activity, tick } = await setup();
    const first = await activity(300, selections, stub(300, "thread_context.json"), stub(300, "gnews_links.json"));
    tick();
    const again = await activity(300, selections, stub(300, "thread_context.json"), stub(300, "gnews_links.json"));
    expect(again).toEqual(first);
    expect(JSON.parse(await store.content(300, RENDER_CONTEXT))).toEqual({
      renderedAt: "2026-09-18T10:42:40.000Z",
      issueNo: 3,
    });
  });
  it("re-renders changed selections, quarantining the stale renders", async () => {
    const { store, activity } = await setup();
    const a = await store.put(
      300,
      "selections.json.v1",
      JSON.stringify({
        must_know: [{ headline: "One", summary: "s", sources: [{ article_id: "A2" }] }],
        should_know: [],
      }),
    );
    await activity(300, a, stub(300, "thread_context.json"), stub(300, "gnews_links.json"));
    const b = await store.put(
      300,
      "selections.json.v2",
      JSON.stringify({
        must_know: [{ headline: "Two", summary: "s", sources: [{ article_id: "A2" }] }],
        should_know: [],
      }),
    );
    const out = await activity(300, b, stub(300, "thread_context.json"), stub(300, "gnews_links.json"));
    expect(await store.get(out.html)).toContain("Two");
    expect(await store.statuses(300, WEB_OUTPUT)).toContain("quarantined");
    expect(await store.statuses(300, EMAIL_OUTPUT)).toContain("quarantined");
  });
});

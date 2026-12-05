import { afterEach, describe, expect, it, vi } from "vitest";
import { log } from "../log.ts";
import type { Email } from "../mail/resend.ts";
import { ArtifactStore } from "../store/artifacts.ts";
import { openDb } from "../store/db.ts";
import { corpusJsonFor, freshDb, migratedDb } from "../store/test-db.ts";
import { opsActivities } from "./ops.ts";

const db = (): Promise<string> => freshDb([305]);
const UNREACHABLE = "postgres://nobody@127.0.0.1:1/none";
const env = {
  HEALTH_ALERT_EMAIL: "ops@example.com",
  RESEND_API_KEY: "re_test",
  RESEND_FROM: "digest@example.com",
  THREADS_ENABLED: "true",
};
const story = (h: string, ids: string[]) => ({
  headline: h,
  summary: `${h}.`,
  sources: ids.map((article_id) => ({ article_id })),
});
afterEach(async () => {
  vi.restoreAllMocks();
});

describe("ops activities", () => {
  it("checkRunHealth returns a run-health alert for a violating run and logs the coherence failure kinds and stale figures", async () => {
    const logSpy = vi.spyOn(log, "info").mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    vi.spyOn(log, "error").mockImplementation(() => undefined);
    const path = await db();
    const store = new ArtifactStore(path);
    await store.put(
      305,
      "attribution.json",
      JSON.stringify({ input: "x", stories: { k: { stale: [{ text: "a" }, { text: "b" }] } } }),
    );
    await store.put(
      305,
      "coherence_report.json",
      JSON.stringify({
        results: [{ pass: false, failed_fields: ["summary"], failure_kinds: { summary: "unsupported" } }],
      }),
    );
    const ops = opsActivities({ dbUrl: path, env, maxAttempts: 3 });
    const req = await ops.checkRunHealth(305, true);
    expect(req).toEqual({
      kind: "run-health",
      runId: 305,
      violations: [
        "ZERO_STORIES: the run completed but shipped no stories",
        "NO_USAGE_RECORDED: no stage recorded a model call, so the curation phase left no trace",
      ],
    });
    expect(logSpy).toHaveBeenCalledWith({
      stage: "coherence",
      runId: 305,
      failureKinds: { contradicted: 0, unsupported: 1, unlabelled: 0 },
    });
    expect(warnSpy).toHaveBeenCalledWith({ stage: "attribute", runId: 305, staleFigures: 2 });
  });
  it("checkRunHealth logs and tracks each shown specific the story's own cited articles do not contain", async () => {
    vi.spyOn(log, "info").mockImplementation(() => undefined);
    vi.spyOn(log, "error").mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    const path = await db();
    const store = new ArtifactStore(path);
    await store.put(
      305,
      "selections.json",
      JSON.stringify({
        must_know: [{ ...story("Oleshky truce ends", ["A1"]), why_it_matters: "" }],
        should_know: [],
        preheader: "p",
      }),
    );
    await store.put(
      305,
      "articles_1.csv",
      "article_id,source_id,title,published,summary\nA1,kyiv_post,Oleshky truce ends,2026-11-18,Ukraine evacuated 167 civilians from Oleshky.\n",
    );
    await store.put(
      305,
      "digest.html",
      `<article><h3>Oleshky truce ends</h3><p class="lede">Ukraine evacuated nearly 200 civilians from Oleshky.</p></article>`,
    );
    const track = vi.fn();
    const ops = opsActivities({ dbUrl: path, env, maxAttempts: 3, track, sourceNames: new Map() });
    await ops.checkRunHealth(305, true);
    const unsupported = [{ story: 0, field: "summary", specific: "200 civilians", kind: "number" }];
    expect(warnSpy).toHaveBeenCalledWith({ stage: "grounding", runId: 305, checked: 4, unsupported });
    expect(track).toHaveBeenCalledWith("digest_grounding", {
      run_id: 305,
      stories: 1,
      checked: 4,
      unsupported: 1,
      names_unchecked: 0,
    });
  });
  it("checkRunHealth grounds a run that holds corpus.json and no articles_N.csv", async () => {
    vi.spyOn(log, "info").mockImplementation(() => undefined);
    vi.spyOn(log, "error").mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    const path = await db();
    const store = new ArtifactStore(path);
    await store.put(
      305,
      "selections.json",
      JSON.stringify({
        must_know: [{ ...story("Oleshky truce ends", ["A1"]), why_it_matters: "" }],
        should_know: [],
        preheader: "p",
      }),
    );
    await store.put(
      305,
      "corpus.json",
      corpusJsonFor({
        A1: {
          url: "https://example.org/1",
          source_id: "kyiv_post",
          title: "Oleshky truce ends",
          published: "2026-11-18",
          summary: "Ukraine evacuated 167 civilians from Oleshky.",
        },
      }),
    );
    await store.put(
      305,
      "digest.html",
      `<article><h3>Oleshky truce ends</h3><p class="lede">Ukraine evacuated nearly 200 civilians from Oleshky.</p></article>`,
    );
    const ops = opsActivities({ dbUrl: path, env, maxAttempts: 3, track: vi.fn(), sourceNames: new Map() });
    await ops.checkRunHealth(305, true);
    const unsupported = [{ story: 0, field: "summary", specific: "200 civilians", kind: "number" }];
    expect(warnSpy).toHaveBeenCalledWith({ stage: "grounding", runId: 305, checked: 4, unsupported });
  });
  it("checkRunHealth skips grounding without failing when a run has no shown page", async () => {
    vi.spyOn(log, "info").mockImplementation(() => undefined);
    vi.spyOn(log, "error").mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    const track = vi.fn();
    const ops = opsActivities({ dbUrl: await db(), env, maxAttempts: 3, track, sourceNames: new Map() });
    await ops.checkRunHealth(305, true);
    expect(track).not.toHaveBeenCalled();
    expect(warnSpy.mock.calls.some(([o]) => (o as { stage?: string }).stage === "grounding")).toBe(false);
  });
  it("checkRunHealth is best-effort: a database it cannot read returns no alert instead of failing the run", async () => {
    const err = vi.spyOn(log, "error").mockImplementation(() => undefined);
    const ops = opsActivities({ dbUrl: UNREACHABLE, env, maxAttempts: 3 });
    expect(await ops.checkRunHealth(305, true)).toBeNull();
    expect(String(err.mock.calls[0]?.[0])).toMatch(/^run-health check FAILED to run for run 305 \(non-fatal\)/);
  });
  it("checkFeeds reads the threshold from HEALTH_ALERT_THRESHOLD", async () => {
    const path = await db();
    for (let i = 0; i < 2; i++)
      await openDb(path).run(
        "INSERT INTO source_fetches (source_id, is_success, run_id) VALUES ('the_hindu', false, 305)",
      );
    expect(await opsActivities({ dbUrl: path, env, maxAttempts: 3 }).checkFeeds(305, ["the_hindu"])).toBeNull();
    expect(
      await opsActivities({ dbUrl: path, env: { ...env, HEALTH_ALERT_THRESHOLD: "2" }, maxAttempts: 3 }).checkFeeds(
        305,
        ["the_hindu"],
      ),
    ).toMatchObject({ kind: "source-health", failing: [["the_hindu", 2]], threshold: 2 });
  });
  it("alert sends through the injected sender", async () => {
    vi.spyOn(log, "info").mockImplementation(() => undefined);
    const sent: Email[] = [];
    const send = (e: Email) => {
      sent.push(e);
      return Promise.resolve({ id: "em" });
    };
    const ops = opsActivities({ dbUrl: await db(), env, maxAttempts: 3, send });
    await ops.alert({ kind: "run-health", runId: 305, violations: ["ZERO_STORIES: x"] });
    expect(sent.map((e) => e.subject)).toEqual(["[Alert] Run 305 completed but violated 1 invariant(s)"]);
  });
  it("a run-failed alert reads the day's broadcast state, so a send the workflow never heard back from is not called unsent", async () => {
    vi.spyOn(log, "info").mockImplementation(() => undefined);
    const path = await migratedDb([{ id: 305, runAt: "2026-09-23 10:25:00" }]);
    await openDb(path).exec(
      "INSERT INTO issues (issue_date, revision, run_id, html) VALUES ('2026-09-23', 1, 305, ''); INSERT INTO sends (issue_date, run_id, revision, status, resend_id) VALUES ('2026-09-23', 305, 1, 'sending', 'b1')",
    );
    const sent: Email[] = [];
    const send = (e: Email) => {
      sent.push(e);
      return Promise.resolve({ id: "em" });
    };
    await opsActivities({ dbUrl: path, env, maxAttempts: 3, send }).alert({
      kind: "run-failed",
      workflowId: "digest-2026-09-23",
      runId: 305,
      reason: "deadline",
      timedOut: true,
      sent: false,
    });
    expect(sent[0]?.subject).toBe("[Alert] digest-2026-09-23 timed out after the digest was sent (run 305)");
    expect(sent[0]?.html).not.toContain("--resume");
  });
  it("checkPreSend adds the cut-over hold to a clean run dated on or before HOLD_ALWAYS_THROUGH, and not after", async () => {
    vi.spyOn(log, "info").mockImplementation(() => undefined);
    const path = await db();
    const sel = {
      must_know: [{ ...story("Ceasefire holds", ["A1"]), why_it_matters: "It matters." }],
      should_know: [story("Storm nears", ["A2"]), story("Chips report", ["A3"]), story("Vote delayed", ["A4"])],
      preheader: "A ceasefire holds.",
    };
    const store = new ArtifactStore(path);
    await store.put(305, "selections.json", JSON.stringify(sel));
    await store.put(305, "draft_selections.json", JSON.stringify({ ...sel, preheader: "" }));
    const check = (through: string) =>
      opsActivities({
        dbUrl: path,
        env: { ...env, THREADS_ENABLED: "false", HOLD_ALWAYS_THROUGH: through },
        maxAttempts: 3,
      }).checkPreSend(305);
    expect(await check("2026-09-18")).toEqual([
      "CUTOVER_HOLD: every run through 2026-09-18 holds for the cut-over (HOLD_ALWAYS_THROUGH); no check failed",
    ]);
    expect(await check("2026-09-17")).toEqual([]);
  });
  it("healthcheck maps success to the bare ping URL and logs through /log", async () => {
    const urls: string[] = [];
    const fetch = ((url: string) => {
      urls.push(url);
      return Promise.resolve(new Response("OK"));
    }) as unknown as typeof globalThis.fetch;
    const ops = opsActivities({
      dbUrl: await db(),
      env: { HEALTHCHECK_PING_URL: "https://hc-ping.com/u" },
      maxAttempts: 3,
      fetch,
    });
    await ops.healthcheck("start");
    await ops.healthcheck("success");
    await ops.healthcheck("fail");
    await ops.healthcheckLog("curation start");
    expect(urls).toEqual([
      "https://hc-ping.com/u/start",
      "https://hc-ping.com/u",
      "https://hc-ping.com/u/fail",
      "https://hc-ping.com/u/log",
    ]);
  });
});

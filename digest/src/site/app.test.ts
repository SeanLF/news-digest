import { createHash } from "node:crypto";
import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";
import { log } from "../log.ts";
import { makeToken } from "./subscribe.ts";
import { fakeData, renderedIssue, testApp, testConfig } from "./testing.ts";
import type { SiteData } from "./data.ts";
import { sourcesJs } from "./pages/blobs.ts";
import type { CatalogueEntry } from "./sources.ts";

const get = (app: ReturnType<typeof testApp>, path: string, headers: Record<string, string> = {}, method = "GET") =>
  app.request(path, { method, headers });

const ISSUE_HTML = renderedIssue();

const STORED_MD = "## Must Know\n\n### A headline\n\nA summary.";
const withIssue = (over: Partial<SiteData> = {}) =>
  fakeData({
    issue: async (d) =>
      d === "2026-09-01" ? { html: ISSUE_HTML, preheader: "A day's news", markdown: STORED_MD } : undefined,
    latestIssueDate: async () => "2026-09-01",
    ...over,
  });

const LD_JSON = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g;
const parse = (text: string): unknown => JSON.parse(text);
const ldJson = (html: string): unknown[] => [...html.matchAll(LD_JSON)].map((m) => parse(m[1]!));
const inlineBlocks = (html: string) =>
  [...html.replaceAll(LD_JSON, "").matchAll(/<(script|style)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi)].map((m) => ({
    kind: m[1]!.toLowerCase(),
    attrs: m[2]!,
    body: m[3]!,
  }));
const sha = (body: string) => `'sha256-${createHash("sha256").update(body, "utf8").digest("base64")}'`;
const directive = (csp: string, name: string) =>
  csp
    .split(";")
    .map((d) => d.trim())
    .find((d) => d.startsWith(`${name} `)) ?? "";

describe("security headers", () => {
  const REQUIRED = {
    "strict-transport-security": "max-age=31536000; includeSubDomains; preload",
    "x-content-type-options": "nosniff",
    "x-frame-options": "SAMEORIGIN",
    "referrer-policy": "strict-origin-when-cross-origin",
  };

  it.each(["/", "/sources", "/issues/2026-09-01", "/feed.xml", "/today", "/no/such/page", "/health"])(
    "are on %s",
    async (path) => {
      const res = await get(testApp(withIssue()), path);
      for (const [k, v] of Object.entries(REQUIRED)) expect(res.headers.get(k), k).toBe(v);
      expect(res.headers.get("permissions-policy")).toMatch(/camera=\(\).*geolocation=\(\).*microphone=\(\)/);
      const csp = res.headers.get("content-security-policy") ?? "";
      expect(csp).not.toContain("nonce-");
      expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/);
      expect(csp).not.toMatch(/style-src [^;]*unsafe-inline/);
      expect(csp).toContain("frame-ancestors 'self'");
      expect(csp).toContain("object-src 'none'");
      expect(csp).toContain("base-uri 'none'");
    },
  );

  it.each(["/", "/sources", "/stats", "/threads", "/search?q=x", "/feedback", "/issues/2026-09-01", "/no/such/page"])(
    "the CSP on %s allows every inline <script> and <style> by its hash, and is the same on every response",
    async (path) => {
      const app = testApp(withIssue());
      const [a, b] = [await get(app, path), await get(app, path)];
      const csp = a.headers.get("content-security-policy") ?? "";
      expect(b.headers.get("content-security-policy")).toBe(csp);
      const html = await a.text();
      expect(html).not.toMatch(/nonce=/);
      const blocks = inlineBlocks(html);
      expect(blocks.some((x) => x.kind === "script")).toBe(true);
      expect(blocks.some((x) => x.kind === "style")).toBe(true);
      for (const x of blocks) expect(directive(csp, `${x.kind}-src`), x.body.slice(0, 60)).toContain(sha(x.body));
    },
  );

  it("hashes the stored issue's own <style> blocks", async () => {
    const html = ISSUE_HTML.replace("</head>", "<style>.from-the-email{color:red}</style></head>");
    const res = await get(
      testApp(withIssue({ issue: async () => ({ html, preheader: "", markdown: null }) })),
      "/issues/2026-09-01",
    );
    expect(directive(res.headers.get("content-security-policy") ?? "", "style-src")).toContain(
      sha(".from-the-email{color:red}"),
    );
  });

  it("hashes a CRLF stylesheet as the browser parses it, with LF", async () => {
    const html = ISSUE_HTML.replace("</head>", "<style>.a{}\r\n.b{}</style></head>");
    const res = await get(
      testApp(withIssue({ issue: async () => ({ html, preheader: "", markdown: null }) })),
      "/issues/2026-09-01",
    );
    expect(directive(res.headers.get("content-security-policy") ?? "", "style-src")).toContain(sha(".a{}\n.b{}"));
  });

  it("never blesses a script inside a stored issue: its hash is not in the header", async () => {
    const html = ISSUE_HTML.replace("</body>", "<script>alert(1)</script></body>");
    const res = await get(
      testApp(withIssue({ issue: async () => ({ html, preheader: "", markdown: null }) })),
      "/issues/2026-09-01",
    );
    expect(await res.text()).toContain("<script>alert(1)</script>");
    const scriptSrc = directive(res.headers.get("content-security-policy") ?? "", "script-src");
    expect(scriptSrc).toMatch(/^script-src( 'sha256-[A-Za-z0-9+/=]+')+$/);
    expect(scriptSrc).not.toContain(sha("alert(1)"));
  });

  it("allows no inline script on a response with none", async () => {
    const res = await get(testApp(withIssue()), "/feed.xml");
    expect(directive(res.headers.get("content-security-policy") ?? "", "script-src")).toBe("script-src 'none'");
  });
});

const LEGACY = `<!DOCTYPE html>
<html lang="en">
<head><title>Old</title><style>:root{--accent:#00f;--bg:#000}body{max-width:600px;margin:0 auto}a{color:var(--accent)}</style></head>
<body style="font-family:Georgia">
<div class="container"><h1>Sean's Daily Digest</h1><footer><p>old footer</p></footer></div>
</body>
</html>`;
const legacyPage = async (html: string) => {
  const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
  const res = await get(
    testApp(withIssue({ issue: async () => ({ html, preheader: "", markdown: null }) }), {
      cfg: testConfig({ CONTACT_EMAIL: "hi@digest.example" }),
    }),
    "/issues/2026-09-01",
  );
  const errors = error.mock.calls.length;
  error.mockRestore();
  return { errors, page: await res.text() };
};

const story = (headline: string) => ({ headline, summary: "x", why_it_matters: "y", sources: [] });
const RAIL_HTML = renderedIssue({
  must_know: [story("Iran & US talk"), story("Troops sent")],
  should_know: [story("Pope visits Metz")],
});

describe("the story rail", () => {
  it("lists every story in order, must-know then should-know, each a link to its article with the headline as its text", async () => {
    const app = testApp(withIssue({ issue: async () => ({ html: RAIL_HTML, preheader: "", markdown: null }) }));
    const res = await get(app, "/issues/2026-09-01");
    const html = await res.text();
    const rail = html.match(/<nav class="rail"[\s\S]*?<\/nav>/)?.[0] ?? "";
    expect(rail).toContain('aria-label="Stories in this issue"');
    const links = [
      ...rail.matchAll(/<li class="(mk|sk)"><a href="#([^"]+)"><span class="rail-tip">([^<]*)<\/span><\/a><\/li>/g),
    ].map((m) => [m[1], m[2], m[3]]);
    expect(links).toEqual([
      ["mk", "iran-us-talk", "Iran &amp; US talk"],
      ["mk", "troops-sent", "Troops sent"],
      ["sk", "pope-visits-metz", "Pope visits Metz"],
    ]);
    const csp = res.headers.get("content-security-policy") ?? "";
    for (const x of inlineBlocks(html))
      expect(directive(csp, `${x.kind}-src`), x.body.slice(0, 60)).toContain(sha(x.body));
  });
  it("is left off an issue with fewer than two stories, and off a pre-redesign issue", async () => {
    const one = await (await get(testApp(withIssue()), "/issues/2026-09-01")).text();
    expect(one).not.toContain('class="rail"');
    const { page } = await legacyPage(LEGACY);
    expect(page).not.toContain('class="rail"');
  });
});

describe("structured data", () => {
  it("puts exactly one parseable application/ld+json script in an issue page's head, marked AI-generated", async () => {
    const html = await (await get(testApp(withIssue()), "/issues/2026-09-01")).text();
    const head = html.slice(0, html.indexOf("</head>"));
    expect(head.match(/application\/ld\+json/g)).toHaveLength(1);
    expect(ldJson(head)).toEqual([
      expect.objectContaining({
        "@type": "NewsArticle",
        description: "A day's news",
        url: "https://digest.example/issues/2026-09-01",
        digitalSourceType: "https://schema.org/TrainedAlgorithmicMediaDigitalSource",
      }),
    ]);
  });
  it("puts exactly one parseable application/ld+json script in the home page's head", async () => {
    const html = await (await get(testApp(withIssue()), "/")).text();
    const head = html.slice(0, html.indexOf("</head>"));
    expect(head.match(/application\/ld\+json/g)).toHaveLength(1);
    expect(ldJson(head)).toEqual([expect.objectContaining({ "@type": "WebSite", name: "News Digest" })]);
  });
});

describe("the issue page", () => {
  it("injects the site's chrome at every needle of the real template", async () => {
    const error = vi.spyOn(log, "error");
    const html = await (
      await get(testApp(withIssue(), { cfg: testConfig({ CONTACT_EMAIL: "hi@digest.example" }) }), "/issues/2026-09-01")
    ).text();
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
    expect(html).toContain('<a href="#main" class="skip-link">');
    expect(html).toContain('class="topbar"');
    expect(html).toContain('href="/issues/2026-09-01/translate"');
    expect(html).toContain("footer-feedback");
    expect(html).toContain('id="themeBtn"');
    expect(html).toContain('<meta property="og:title" content="News Digest – 2026-09-01">');
    expect(html).toContain('<link rel="alternate" type="text/markdown" href="/issues/2026-09-01.md">');
  });

  it("logs a missed injection as an error naming the needle and the date, and still serves the page", async () => {
    const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
    const html = ISSUE_HTML.replace('<p class="footer-meta">', "<p>").replace("</footer>", "</div>");
    const cfg = testConfig({ CONTACT_EMAIL: "hi@digest.example" });
    const res = await get(
      testApp(withIssue({ issue: async () => ({ html, preheader: "", markdown: null }) }), { cfg }),
      "/issues/2026-09-01",
    );
    expect(res.status).toBe(200);
    const lines = error.mock.calls.map((c) => c[0] as Record<string, unknown>);
    error.mockRestore();
    expect(lines).toEqual([expect.objectContaining({ site: "issue", date: "2026-09-01", needle: "</footer>" })]);
    expect(lines[0]).not.toHaveProperty("level");
  });

  it("puts the nav right after <body ...> on a pre-redesign issue, with no error", async () => {
    const { errors, page } = await legacyPage(LEGACY);
    expect(errors).toBe(0);
    const body = page.indexOf('<body style="font-family:Georgia">');
    expect(body).toBeGreaterThan(0);
    const after = page.slice(body);
    expect(after.indexOf('class="skip-link"')).toBeLessThan(after.indexOf('class="topbar"'));
    expect(after.indexOf('class="topbar"')).toBeLessThan(after.indexOf('<div class="container">'));
    expect(page).toContain('href="/issues/2026-09-01/translate"');
    expect(page).toContain("footer-feedback");
    expect(after.indexOf('id="main"')).toBeGreaterThan(after.indexOf('class="topbar"'));
    expect(after.indexOf('id="main"')).toBeLessThan(after.indexOf('<div class="container">'));
  });

  it("gives the fallback nav its own tokens, scoped to it, so the old body's --accent and --bg neither reach it nor change", async () => {
    const { page } = await legacyPage(LEGACY);
    expect(page).toMatch(/<div class="site-chrome">\s*<div class="topbar">/);
    const css = inlineBlocks(page).find((b) => b.kind === "style" && b.body.includes(".site-chrome"))?.body ?? "";
    const scoped = /\.site-chrome\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    for (const token of ["--sans", "--muted", "--hair", "--accent", "--accent-ink", "--bg"])
      expect(scoped, token).toContain(`${token}:`);
    const legacyCss = css.slice(css.indexOf(".site-chrome"));
    for (const [, selector] of legacyCss.matchAll(/(?:^|})\s*([^{}@]+)\{/g))
      expect(selector!.trim(), selector).toMatch(/^\.site-chrome\b/);
    expect(page).not.toContain('id="themeBtn"');
  });

  it("prepends the nav, after the head, to an issue with no <body> tag at all", async () => {
    const { errors, page } = await legacyPage(
      LEGACY.replace('<body style="font-family:Georgia">', "").replace("</body>", ""),
    );
    expect(errors).toBe(0);
    const head = page.indexOf("</head>");
    expect(page.indexOf('class="skip-link"')).toBeGreaterThan(head);
    expect(page.indexOf('class="topbar"')).toBeLessThan(page.indexOf('<div class="container">'));
  });

  it("keeps the redesign's nav inside .paper and its own tokens, with no fallback styles", async () => {
    const html = await (await get(testApp(withIssue()), "/issues/2026-09-01")).text();
    expect(html).toContain('<div class="paper"><div class="topbar">');
    expect(html).not.toContain("site-chrome");
    expect(html).toContain('id="themeBtn"');
  });

  it("serves the issue's stored Markdown under the site's title, by suffix and by Accept, varying on Accept", async () => {
    const app = testApp(withIssue());
    for (const res of [
      await get(app, "/issues/2026-09-01.md"),
      await get(app, "/issues/2026-09-01", { accept: "text/markdown" }),
    ]) {
      expect(res.status).toBe(200);
      expect(res.headers.get("vary")).toBe("accept");
      expect(await res.text()).toBe(`# News Digest — 2026-09-01\n\n${STORED_MD}\n`);
    }
    expect((await get(app, "/issues/2026-09-01")).headers.get("vary")).toBe("accept");
  });

  it("404s the Markdown of an issue that has none, and still serves its page", async () => {
    const app = testApp(withIssue({ issue: async () => ({ html: ISSUE_HTML, preheader: "", markdown: null }) }));
    for (const res of [
      await get(app, "/issues/2026-09-01.md"),
      await get(app, "/issues/2026-09-01", { accept: "text/markdown" }),
    ]) {
      expect(res.status).toBe(404);
      expect(res.headers.get("vary")).toBe("accept");
    }
    expect((await get(app, "/issues/2026-09-01")).status).toBe(200);
  });

  it("negotiates Markdown, and an explicit .md never 406s", async () => {
    const app = testApp(withIssue());
    const md = await get(app, "/issues/2026-09-01", { accept: "text/markdown" });
    expect(md.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(md.headers.get("link")).toBe('</issues/2026-09-01>; rel="alternate"; type="text/html"');
    expect((await get(app, "/issues/2026-09-01", { accept: "image/png" })).status).toBe(406);
    expect((await get(app, "/issues/2026-09-01.md", { accept: "image/png" })).status).toBe(200);
  });

  it("is a friendly 404 for a date with no issue and for a non-date", async () => {
    const app = testApp(withIssue());
    for (const p of ["/issues/2019-01-01", "/issues/not-a-date"]) {
      const res = await get(app, p);
      expect(res.status).toBe(404);
      expect(await res.text()).toContain('<p class="nf-code">404</p>');
    }
  });

  it("answers a database failure with 503, never a 404 that hides the outage", async () => {
    const res = await get(
      testApp(withIssue({ issue: () => Promise.reject(new Error("db down")) })),
      "/issues/2026-09-01",
    );
    expect(res.status).toBe(503);
  });
});

describe("routing", () => {
  it("serves a path with a trailing slash as the path", async () => {
    expect((await get(testApp(withIssue()), "/sources/")).status).toBe(200);
  });

  it.each([
    ["GET", "/subscribe", "POST"],
    ["POST", "/feed.xml", "GET,HEAD"],
    ["POST", "/2026-09-01", "GET,HEAD"],
  ])("answers %s %s with 405 and its Allow", async (method, path, allow) => {
    const res = await get(testApp(withIssue()), path, {}, method);
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe(allow);
  });

  it("answers HEAD on a GET route", async () => {
    const res = await get(testApp(withIssue()), "/feed.xml", {}, "HEAD");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
  });

  it.each([
    ["/today", 307, "/issues/2026-09-01"],
    ["/today/translate?lang=de", 307, "/issues/2026-09-01/translate?lang=de"],
    ["/today/translate?lang=en", 307, "/issues/2026-09-01/translate"],
    ["/2026-09-01", 308, "/issues/2026-09-01"],
    ["/2026-09-01.md", 308, "/issues/2026-09-01.md"],
    ["/2026-09-01/translate?lang=fr", 308, "/issues/2026-09-01/translate?lang=fr"],
    ["/translate?to=//evil.example", 307, "https://digest-example.translate.goog/?_x_tr_sl=en&_x_tr_tl=fr&_x_tr_hl=fr"],
    ["/llms-full.txt", 307, "/index.md"],
  ])("redirects %s", async (path, status, location) => {
    const res = await get(testApp(withIssue()), path);
    expect(res.status).toBe(status);
    expect(res.headers.get("location")).toBe(location);
  });

  it("refuses half a threads cursor", async () => {
    expect((await get(testApp(withIssue()), "/threads?before=2026-09-01")).status).toBe(400);
    expect((await get(testApp(withIssue()), "/threads/more?before=&before_id=1")).status).toBe(400);
  });

  it("answers a malformed number the way the typed query did: 400", async () => {
    expect((await get(testApp(withIssue()), "/stats.json?days=abc")).status).toBe(400);
  });
});

const mail = () => ({
  contacts: {
    create: vi.fn(async () => ({ data: { id: "c", object: "contact" as const }, error: null, headers: null })),
  },
  emails: { send: vi.fn(async () => ({ data: { id: "e" }, error: null, headers: null })) },
});
const post = (app: ReturnType<typeof testApp>, email: string, ip = "198.51.100.9") =>
  app.request("/subscribe", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": ip },
    body: `email=${encodeURIComponent(email)}`,
  });

describe("subscribe", () => {
  const SUBS = {
    RESEND_API_KEY: "re_test",
    RESEND_AUDIENCE_ID: "aud",
    RESEND_FROM: "digest@send.digest.example",
    SUBSCRIBE_TOKEN_SECRET: "a-secret-of-at-least-16",
  };

  it("mails a signed confirmation link, and never logs the address", async () => {
    const m = mail();
    const logs = [vi.spyOn(log, "info"), vi.spyOn(log, "warn"), vi.spyOn(log, "error")];
    const app = testApp(fakeData(), { cfg: testConfig(SUBS), mail: m });
    const res = await post(app, "Reader@Gmail.com");
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/?pending=1");
    expect(m.contacts.create).not.toHaveBeenCalled();
    const sent = (m.emails.send.mock.calls[0] as unknown as [{ to: string[]; html: string }])[0];
    expect(sent.to).toEqual(["reader@gmail.com"]);
    expect(sent.html).toMatch(/https:\/\/digest\.example\/confirm\?token=[\w-]+\.[\w-]+/);
    for (const l of logs) {
      for (const call of l.mock.calls) expect(JSON.stringify(call)).not.toMatch(/reader@gmail\.com/i);
      l.mockRestore();
    }
  });

  it("adds the contact only once the link is followed", async () => {
    const m = mail();
    const app = testApp(fakeData(), { cfg: testConfig(SUBS), mail: m });
    const token = makeToken(
      SUBS.SUBSCRIBE_TOKEN_SECRET,
      "reader@gmail.com",
      Math.floor(Date.parse("2026-09-24T00:00:00Z") / 1000),
    );
    const res = await get(app, `/confirm?token=${token}`);
    expect(res.headers.get("location")).toBe("/?subscribed=1");
    expect(m.contacts.create).toHaveBeenCalledWith({ audienceId: "aud", email: "reader@gmail.com" });
    expect((await get(app, "/confirm?token=forged.token")).headers.get("location")).toBe("/?subscribe_error=1");
  });

  it("refuses an invalid or disposable address before spending a request", async () => {
    const m = mail();
    const app = testApp(fakeData(), { cfg: testConfig(SUBS), mail: m });
    for (const e of ["not-an-address", "someone@yopmail.com"])
      expect((await post(app, e)).headers.get("location")).toBe("/?subscribe_invalid=1");
    expect(m.emails.send).not.toHaveBeenCalled();
  });

  it("allows five attempts an hour from one address", async () => {
    const app = testApp(fakeData(), { cfg: testConfig(SUBS), mail: mail() });
    const locations = [];
    for (let i = 0; i < 6; i++)
      locations.push((await post(app, "reader@gmail.com", "203.0.113.50")).headers.get("location"));
    expect(locations.slice(0, 5).every((l) => l === "/?pending=1")).toBe(true);
    expect(locations[5]).toBe("/?subscribe_ratelimited=1");
    expect((await post(app, "reader@gmail.com", "203.0.113.51")).headers.get("location")).toBe("/?pending=1");
  });

  it("adds directly only when double opt-in is switched off on purpose", async () => {
    const m = mail();
    const app = testApp(fakeData(), { cfg: testConfig({ ...SUBS, SUBSCRIBE_DOUBLE_OPT_IN: "false" }), mail: m });
    expect((await post(app, "reader@gmail.com")).headers.get("location")).toBe("/?subscribed=1");
    expect(m.contacts.create).toHaveBeenCalledOnce();
    expect(m.emails.send).not.toHaveBeenCalled();
  });

  it("shows the subscribe band only when subscriptions are configured", async () => {
    const on = await (
      await get(
        testApp(
          fakeData({ indexMeta: async () => ({ total: 0, firstDate: null, newestDate: null, totalStories: 0 }) }),
          { cfg: testConfig(SUBS) },
        ),
        "/",
      )
    ).text();
    expect(on).toContain('id="subscribe"');
    expect(await (await get(testApp(fakeData()), "/")).text()).not.toContain('id="subscribe"');
  });
});

describe("the retired /ask and MCP surface", () => {
  it.each([
    "/ask",
    "/ask.json",
    "/connect",
    "/mcp/tools.json",
    "/mcp/tools/get_issue.json",
    "/.well-known/mcp.json",
    "/.well-known/mcp/server-card.json",
  ])("%s is the ordinary 404 page", async (path) => {
    const app = testApp(withIssue());
    const res = await get(app, path);
    expect(res.status).toBe(404);
    expect(await res.text()).toContain('<p class="nf-code">404</p>');
    expect([404, 405]).toContain((await get(app, path, {}, "POST")).status);
  });

  it("is linked from nowhere", async () => {
    const app = testApp(withIssue());
    for (const path of ["/", "/sources", "/issues/2026-09-01", "/llms.txt", "/index.md"]) {
      const body = await (await get(app, path)).text();
      expect(body, path).not.toMatch(/\/(ask|connect)\b|\/mcp\/|\.well-known\/mcp/);
    }
  });
});

describe("health", () => {
  it("is healthy when the database answers, 503 when it does not", async () => {
    expect(await (await get(testApp(fakeData()), "/health")).json()).toEqual({ status: "healthy" });
    const down = await get(testApp(fakeData({ ping: () => Promise.reject(new Error("down")) })), "/health");
    expect(down.status).toBe(503);
  });
});

const stream = (chunks: Uint8Array[], fail = false) =>
  new ReadableStream<Uint8Array>({
    start(ctl) {
      for (const c of chunks) ctl.enqueue(c);
      if (fail) ctl.error(new Error("aborted"));
      else ctl.close();
    },
  });

describe("hostile requests", () => {
  it("refuses a body over the limit, chunked or not, before reading it whole", async () => {
    const big = stream(Array.from({ length: 40 }, () => new Uint8Array(16 * 1024).fill(97)));
    const res = await testApp(fakeData()).request("/subscribe", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: big,
      duplex: "half",
    } as RequestInit);
    expect(res.status).toBe(413);
  });

  it.each(["/threads?before=garbage&before_id=1", "/threads/more?before=2026-09-01%2000:00:00.5&before_id=1"])(
    "refuses a cursor the site never wrote: %s",
    async (path) => {
      expect((await testApp(fakeData()).request(path)).status).toBe(400);
    },
  );
});

describe("the top bar", () => {
  it.each(["/", "/sources", "/issues/2026-09-01"])("keeps every control inside a named nav on %s", async (path) => {
    const html = await (await get(testApp(withIssue()), path)).text();
    expect(html).toMatch(
      /<div class="topbar"><nav class="topnav" aria-label="Site navigation">.*?<\/nav><nav class="topright" aria-label="Reader tools">.*?<\/nav><\/div>/s,
    );
  });
});

describe("landmarks (axe's region rule)", () => {
  it("puts the stats period toolbar inside <main>", async () => {
    const html = await (await get(testApp(withIssue()), "/stats")).text();
    expect(html.indexOf('<main id="main" tabindex="-1">')).toBeGreaterThan(-1);
    expect(html.indexOf('<div class="toolbar">')).toBeGreaterThan(html.indexOf('<main id="main" tabindex="-1">'));
  });

  it("wraps the issue masthead in the page's one <header>", async () => {
    const html = await (await get(testApp(withIssue()), "/issues/2026-09-01")).text();
    expect(html).toMatch(/<header>\s*<table role="presentation" class="masthead"/);
    expect(html.match(/<header[\s>]/g)).toHaveLength(1);
  });
});

const under12 = (html: string) =>
  [...html.matchAll(/font-size\s*:\s*(\d*\.?\d+)(px|rem)/g)]
    .map((m) => Number(m[1]) * (m[2] === "rem" ? 16 : 1))
    .filter((n) => n < 12);
const oneThread = async () => ({
  label: "Talks",
  status: "active",
  installments: [
    {
      day: "2026-09-01",
      issueDate: "2026-09-01",
      story: "Talks open",
      content: "They met.",
      headlines: [],
      pageAnchors: [],
    },
  ],
  openQuestions: [{ question: "Will they meet again?", raisedContent: "They met." }],
});

describe("small text", () => {
  it.each(["/", "/sources", "/threads", "/thread/1", "/stats", "/no-such-page"])(
    "sets nothing below 12px on %s",
    async (path) => {
      const res = await get(testApp(withIssue({ thread: oneThread, mergedInto: async () => null })), path);
      expect(res.status).toBe(path === "/no-such-page" ? 404 : 200);
      expect(under12(await res.text())).toEqual([]);
    },
  );
  it("keeps each part of a page's subtitle on one line", async () => {
    for (const path of ["/", "/sources"]) {
      const kicker =
        /<span class="kicker">([\s\S]*?)<\/span><span class="stat">/.exec(
          await (await get(testApp(withIssue()), path)).text(),
        )?.[1] ?? "";
      expect(
        kicker.split(" · ").every((part) => /^<span class="kw">[^<]*<\/span>$/.test(part)),
        kicker,
      ).toBe(true);
    }
  });
  it("lets the counts under a title wrap between their parts", async () => {
    for (const path of ["/", "/sources", "/stats"]) {
      const html = await (await get(testApp(withIssue()), path)).text();
      const stat = /<span class="stat">([\s\S]*?)<\/span><\/div>/.exec(html)?.[1] ?? "";
      expect(stat.split(" · ").length, path).toBeGreaterThan(1);
      expect(
        stat.split(" · ").every((part) => part.startsWith('<span class="kw">')),
        stat,
      ).toBe(true);
      expect(html).not.toMatch(/\.stat\{[^}]*white-space:nowrap/);
    }
  });
  it("keeps the spectrum labels under their bars", async () => {
    expect(await (await get(testApp(withIssue()), "/sources")).text()).toMatch(
      /\.spec-counts, \.spec-labels\{display:grid; grid-template-columns:repeat\(7,minmax\(0,1fr\)\);\}/,
    );
  });
});

const installment = (day: string, headline: string, ...facts: string[]) => ({
  day,
  issueDate: day,
  story: headline,
  content: JSON.stringify({ whats_new: facts.map((fact) => ({ fact, sources: [] })) }),
  headlines: [`${headline}, say envoys`],
  pageAnchors: ["another-story"],
});
const threadApp = (installments: ReturnType<typeof installment>[]) =>
  testApp(
    fakeData({
      mergedInto: async () => null,
      thread: async () => ({ label: "Talks", status: "active", installments, openQuestions: [] }),
    }),
  );

describe("the thread page's lead", () => {
  it("is labelled as the latest day's update, dated and linked to its issue, not as the story so far", async () => {
    const html = await (
      await get(
        threadApp([
          installment("2026-09-02", "Talks end", "They signed.", "They left."),
          installment("2026-09-01", "Talks open", "They met."),
        ]),
        "/thread/1",
      )
    ).text();
    expect(html).not.toContain("The story so far");
    const mast = /<header class="mast">([\s\S]*?)<\/header>/.exec(html)![1]!;
    expect(mast).toContain('<span class="date">Latest update · 2 Sep 2026</span>');
    expect(mast).toContain('href="/issues/2026-09-02"');
    expect(mast).toContain("They signed. They left.");
  });
  it("is not repeated by the timeline, which holds the earlier days", async () => {
    const html = await (
      await get(
        threadApp([
          installment("2026-09-02", "Talks end", "They signed."),
          installment("2026-09-01", "Talks open", "They met."),
        ]),
        "/thread/1",
      )
    ).text();
    const main = html.slice(html.indexOf('<main id="main"'));
    expect(main).not.toContain("They signed.");
    expect(main).toContain("They met.");
    expect(main).toContain("Earlier updates");
  });
  it("stands alone when the thread has one update", async () => {
    const html = await (
      await get(threadApp([installment("2026-09-02", "Talks end", "They signed.")]), "/thread/1")
    ).text();
    expect(html).toContain("They signed.");
    expect(html).not.toContain("Earlier updates");
    expect(html).not.toContain('class="timeline"');
  });
  it("says so when the latest update recorded no facts, and still links its issue", async () => {
    const html = await (await get(threadApp([installment("2026-09-02", "Talks end")]), "/thread/1")).text();
    const mast = /<header class="mast">([\s\S]*?)<\/header>/.exec(html)![1]!;
    expect(mast).toContain("No details were recorded for this update.");
    expect(mast).toContain('href="/issues/2026-09-02"');
  });
});

const issueLinks = async (over: { headlines?: string[]; pageAnchors?: string[] }) => {
  const entry = { ...installment("2026-09-01", "Talks open", "They met."), ...over };
  const html = await (await get(threadApp([entry, entry]), "/thread/1")).text();
  return [...html.matchAll(/class="issue" href="([^"]+)"/g)].map((m) => m[1]);
};
const twice = (href: string) => [href, href];

describe("a thread entry's link to its issue", () => {
  it("lands on the story, in the lead and in the timeline", async () => {
    expect(await issueLinks({ pageAnchors: ["another-story", "talks-open-say-envoys"] })).toEqual(
      twice("/issues/2026-09-01#talks-open-say-envoys"),
    );
  });
  it("goes to the top of the issue when the page has no such story", async () => {
    expect(await issueLinks({ pageAnchors: ["another-story"] })).toEqual(twice("/issues/2026-09-01"));
    expect(await issueLinks({ pageAnchors: [] })).toEqual(twice("/issues/2026-09-01"));
  });
  it("goes to the top of the issue when the run's story is unknown or one of several", async () => {
    const pageAnchors = ["one", "two"];
    expect(await issueLinks({ headlines: [], pageAnchors })).toEqual(twice("/issues/2026-09-01"));
    expect(await issueLinks({ headlines: ["One", "Two"], pageAnchors })).toEqual(twice("/issues/2026-09-01"));
  });
  it("goes to the top of the issue when two stories on the page share the slug", async () => {
    expect(await issueLinks({ headlines: ["One"], pageAnchors: ["one", "one-2"] })).toEqual(
      twice("/issues/2026-09-01"),
    );
  });
});

const threadRow = (id: number, status: string, updateCount: number) => ({
  id,
  label: `Story ${id}`,
  status,
  updatedAt: "2026-09-22T10:00:00Z",
  updateCount,
  latestContent: null,
});
const sectionsOf = (html: string) =>
  [...html.matchAll(/<h2>([^<]*)<\/h2><span class="ct">([^<]*)<\/span><\/div><ul class="threads"[\s\S]*?<\/ul>/g)].map(
    (m) => [m[1], m[2], [...m[0].matchAll(/href="\/thread\/(\d+)"/g)].map((r) => Number(r[1]))],
  );

describe("the threads index", () => {
  const app = testApp(
    fakeData({
      threadIndex: async () => ({
        ongoing: [threadRow(1, "active", 1), threadRow(2, "active", 2), threadRow(3, "active", 1)],
        older: [threadRow(4, "dormant", 1)],
        olderTotal: 7,
      }),
    }),
  );

  it("calls a thread ongoing from its second update, as the issue does, and lists the rest as seen once", async () => {
    const html = await (await get(app, "/threads")).text();
    expect(sectionsOf(html)).toEqual([
      ["Ongoing", "1 thread", [2]],
      ["Seen once so far", "2 threads", [1, 3]],
      ["Earlier", "7 threads", [4]],
    ]);
    expect(html.match(/<span class="st on">Ongoing<\/span>/g)).toHaveLength(1);
    expect(html.match(/<span class="st dorm">Seen once<\/span>/g)).toHaveLength(2);
  });
  it("counts the three groups in its masthead", async () => {
    const html = await (await get(app, "/threads")).text();
    const stat = /<span class="stat">([\s\S]*?)<\/span><\/div>/.exec(html)![1]!.replaceAll(/<[^>]+>/g, "");
    expect(stat).toBe("1 ongoing · 2 seen once · 7 earlier");
  });
});

const threadStatus = async (days: number) => {
  const all = [installment("2026-09-02", "Talks end", "x"), installment("2026-09-01", "Talks open", "y")];
  const html = await (await get(threadApp(all.slice(0, days)), "/thread/1")).text();
  return /<span class="status[^>]*>([^<]*)</.exec(html)![1];
};

describe("a thread page's status", () => {
  it("agrees with the index: ongoing from the second update", async () => {
    expect([await threadStatus(1), await threadStatus(2)]).toEqual(["Seen once", "Ongoing"]);
  });
});

const boxOpenAt = (hash: string, thenHash?: string) => {
  const { window } = new JSDOM(
    `<article id="a"><h3>A</h3><details id="a_sources"><summary>s</summary><p>x</p></details></article>`,
    { runScripts: "outside-only", url: `https://digest.example/issues/2026-09-01${hash}` },
  );
  (window as unknown as { eval: (code: string) => void }).eval(sourcesJs);
  if (thenHash !== undefined) {
    window.location.hash = thenHash;
    window.dispatchEvent(new window.Event("hashchange"));
  }
  return window.document.querySelector("details")!.open;
};

describe("a link to a story's sources", () => {
  it("opens the box, on arrival and from within the page", () => {
    expect(boxOpenAt("#a_sources")).toBe(true);
    expect(boxOpenAt("", "#a_sources")).toBe(true);
  });
  it.each(["#a", "", "#gone"])("leaves the box closed for %j, as links in sent emails expect", (hash) => {
    expect(boxOpenAt(hash)).toBe(false);
  });
  it("is on the issue page, allowed by its policy", async () => {
    const res = await get(testApp(withIssue()), "/issues/2026-09-01");
    expect(await res.text()).toContain(`<script>${sourcesJs}</script>`);
    expect(directive(res.headers.get("content-security-policy") ?? "", "script-src")).toContain(sha(sourcesJs));
  });
});

const homeWith = (sourceIds: string[]) =>
  testApp(
    fakeData({
      indexMeta: async () => ({ total: 1, firstDate: "2026-09-01", newestDate: "2026-09-01", totalStories: 1 }),
      archive: async () => [
        {
          date: "2026-09-01",
          preheader: "p",
          issueNo: 1,
          must: 1,
          should: 0,
          isMonthStart: false,
          sourceIds,
        },
      ],
    }),
  );

describe("the balance bar on the home page", () => {
  it("prints the split it draws, leaving out a side with no source", async () => {
    const html = await (await get(homeWith(["al_jazeera", "al_monitor", "reuters"]), "/")).text();
    expect(html).toContain('<span class="count">3 sources</span></span><span class="split">2 left · 1 center</span>');
    expect(html).toContain('<span class="bias" aria-hidden="true">');
  });
  it("prints none where there is no bar", async () => {
    const html = await (await get(homeWith([]), "/")).text();
    expect(html).toContain('<span class="count">0 sources</span>');
    expect(html).not.toContain('class="split"');
  });
});

const rated = (...biases: string[]): CatalogueEntry[] =>
  biases.map((bias, i) => ({
    id: `s${i}`,
    name: `Outlet ${i}`,
    url: `https://s${i}.example/rss`,
    bias,
    factuality: "high",
    perspective: "western",
    region: "Europe",
    active: true,
  }));

const spectrum = async (...biases: string[]) => {
  const html = await (await get(testApp(fakeData(), { catalogue: rated(...biases) }), "/sources")).text();
  const { document } = new JSDOM(html).window;
  const texts = (selector: string) => [...document.querySelectorAll(selector)].map((e) => e.textContent);
  return {
    counts: texts(".spec-counts span"),
    links: [...document.querySelectorAll(".spec-labels a")].map((a) => [a.textContent, a.getAttribute("href")]),
    sections: [...document.querySelectorAll("section.sec")].map((s) => [
      s.id,
      s.querySelector("h2")!.textContent,
      s.querySelector(".ct")!.textContent,
      s.querySelectorAll("li").length,
    ]),
    picture: document.querySelector(".spec-bar2")!.getAttribute("aria-label"),
    caption: document.querySelector(".spec-cap")!.textContent,
  };
};

describe("the Sources page's spectrum", () => {
  it("counts and lists each outlet under its own rating", async () => {
    expect(await spectrum("lean-left", "left", "center", "lean-left", "right")).toEqual({
      counts: ["", "1", "2", "1", "", "1", ""],
      links: [
        ["Left", "#left"],
        ["Lean left", "#lean-left"],
        ["Centre", "#centre"],
        ["Right", "#right"],
      ],
      sections: [
        ["left", "Left", "1 outlet", 1],
        ["lean-left", "Lean left", "2 outlets", 2],
        ["centre", "Centre", "1 outlet", 1],
        ["right", "Right", "1 outlet", 1],
      ],
      picture: "Outlets by rating: 1 left, 2 lean left, 1 centre, 1 right",
      caption: "5 outlets across the spectrum — none rated far left, lean right or far right.",
    });
  });
  it("names no gap when every rating is held", async () => {
    const all = await spectrum("far-left", "left", "lean-left", "center", "lean-right", "right", "far-right");
    expect(all.caption).toBe("7 outlets across the spectrum.");
  });
});

describe("the stats page's balance", () => {
  it("counts the ratings sourced as the Sources page lists them, and names the folded sides left and right", async () => {
    const usage = ["s0", "s1", "s2"].map((sourceId) => ({ sourceId, tier: "must_know", count: 2 }));
    const base = await fakeData().stats(30, new Date(0));
    const app = testApp(fakeData({ stats: async () => ({ ...base, sourceUsage: usage }) }), {
      catalogue: rated("left", "lean-left", "center", "lean-right"),
    });
    const { document } = new JSDOM(await (await get(app, "/stats")).text()).window;
    const text = document.querySelector("main")!.textContent;
    expect(text).toContain("3 of 7");
    expect([...document.querySelectorAll(".ballegend .k")].map((k) => k.textContent)).toEqual([
      "Left",
      "Centre",
      "Right",
    ]);
    expect(document.querySelector(".sbar")!.getAttribute("aria-label")).toBe(
      "Shipped mix: 67% left, 33% centre, 0% right",
    );
  });
});

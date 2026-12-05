import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EnvSchema, envProblems } from "./env.ts";

const FULL = {
  HEALTH_ALERT_EMAIL: "ops@x",
  RESEND_API_KEY: "re",
  RESEND_FROM: "d@x",
  HEALTHCHECK_PING_URL: "https://hc-ping.com/u",
  BROADCAST_ENABLED: "true",
  RESEND_AUDIENCE_ID: "aud",
  RESEND_LIVE: "true",
};

const READ =
  /env\["([A-Z][A-Z0-9_]+)"\]|env\.([A-Z][A-Z0-9_]+)\b|\b(?:required|seconds)\("([A-Z][A-Z0-9_]+)"|numberFrom\(env, "([A-Z][A-Z0-9_]+)"|_ENV = "([A-Z][A-Z0-9_]+)"/g;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? sourceFiles(join(dir, e.name))
      : e.name.endsWith(".ts") && !e.name.endsWith(".test.ts")
        ? [join(dir, e.name)]
        : [],
  );
}

function variablesRead(): Set<string> {
  const names = new Set<string>();
  for (const f of sourceFiles(join(import.meta.dirname, ".."))) {
    for (const m of readFileSync(f, "utf8").matchAll(READ)) names.add(m.slice(1).find((g) => g !== undefined)!);
  }
  return names;
}

describe("EnvSchema", () => {
  it("declares every variable the code reads", () => {
    const declared = new Set(Object.keys(EnvSchema.shape));
    expect([...variablesRead()].filter((n) => !declared.has(n))).toEqual([]);
  });
  it("declares nothing the code does not read", () => {
    const read = variablesRead();
    expect(Object.keys(EnvSchema.shape).filter((n) => !read.has(n))).toEqual([]);
  });
});

describe("envProblems", () => {
  const DEV_WORKER = {
    ...FULL,
    RESEND_BASE_URL: "http://resend-fake:8025",
    RESEND_API_KEY: "re_dev_resend_fake_not_a_key",
    RESEND_FROM: "news@dev.invalid",
    RESEND_AUDIENCE_ID: "dev-audience",
    TEMPORAL_ADDRESS: "temporal:7233",
    CLAUDE_CODE_OAUTH_TOKEN: "",
    DIGEST_DATABASE_URL: "postgres://postgres:digest@digest-pg:5432/digest?sslmode=disable",
    BROADCAST_ENABLED: "true",
    HOLD_ALWAYS_THROUGH: "",
    DIGEST_RUN_AT: "06:00",
    HEALTH_ALERT_EMAIL: "operator@dev.invalid",
    DIGEST_NAME: "News Digest",
    DIGEST_DOMAIN: "digest-site.news-digest.orb.local",
    ARCHIVE_URL: "https://digest-site.news-digest.orb.local",
    TEMPORAL_UI_URL: "http://127.0.0.1:8233",
    THREADS_ENABLED: "true",
    THREAD_LATEBIND: "true",
  };
  const DEV_SITE = {
    RESEND_BASE_URL: "http://resend-fake:8025",
    RESEND_API_KEY: "re_dev_resend_fake_not_a_key",
    RESEND_FROM: "news@dev.invalid",
    RESEND_AUDIENCE_ID: "dev-audience",
    DIGEST_DATABASE_URL: "postgres://digest_ro:digest_ro@digest-pg:5432/digest?sslmode=disable",
    DIGEST_NAME: "News Digest",
    DIGEST_DOMAIN: "digest-site.news-digest.orb.local",
    HOMEPAGE_URL: "",
    EMBED_ANCESTORS: "",
    SOURCE_URL: "",
    CONTACT_EMAIL: "reader-replies@dev.invalid",
    SUBSCRIBE_TOKEN_SECRET: "dev-only-subscribe-token-secret",
    SUBSCRIBE_DOUBLE_OPT_IN: "true",
  };
  it("has nothing to say about an empty environment", () => {
    expect(envProblems({})).toEqual([]);
  });
  it("has nothing to say about a full production-shaped environment", () => {
    expect(
      envProblems({
        ...FULL,
        PATH: "/usr/bin",
        DIGEST_RUN_AT: "10:25",
        HEALTH_ALERT_THRESHOLD: "3",
        PORT: "8080",
        FULLTEXT_PER_STORY: "3",
        HOMEPAGE_URL: "https://example.org",
        THREADS_ENABLED: "true",
      }),
    ).toEqual([]);
  });
  it("accepts the values the dev stack sets for the worker and the site", () => {
    expect(envProblems(DEV_WORKER)).toEqual([]);
    expect(envProblems(DEV_SITE)).toEqual([]);
  });
  it("names DIGEST_RUN_AT when it is not HH:MM", () => {
    const lines = envProblems({ DIGEST_RUN_AT: "25:00" });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^DIGEST_RUN_AT:/);
  });
  it("names HEALTH_ALERT_THRESHOLD when it is not a number", () => {
    const lines = envProblems({ HEALTH_ALERT_THRESHOLD: "abc" });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^HEALTH_ALERT_THRESHOLD:/);
  });
});

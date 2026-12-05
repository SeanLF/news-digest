import { z } from "zod";

const timeOfDay = z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/, "must be HH:MM, 24-hour UTC");
const finiteNumber = z.string().refine((v) => Number.isFinite(Number(v)), "must be a number");

const nonNegative = (integer: boolean) =>
  z.string().refine(
    (v) => {
      const n = Number(v);
      return v.trim() !== "" && Number.isFinite(n) && n >= 0 && (!integer || Number.isInteger(n));
    },
    integer ? "must be a non-negative integer" : "must be a non-negative number",
  );
const secondsZeroOk = z.string().refine((v) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0;
}, "must be a number of seconds, 0 or more");
const secondsPositive = z.string().refine((v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0;
}, "must be a positive number of seconds");
const isoDay = z.string().refine((v) => {
  const t = v.trim();
  if (!t) return true;
  const d = new Date(`${t}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(t) && !Number.isNaN(d.getTime()) && d.toISOString().startsWith(t);
}, "must be a YYYY-MM-DD date");

export const EnvSchema = z.looseObject({
  AGENTS_DIR: z.string().optional(),
  ARCHIVE_URL: z.string().optional(),
  AUTHOR_NAME: z.string().optional(),
  AUTHOR_URL: z.string().optional(),
  BAND_DB: z.string().optional(),
  BROADCAST_ENABLED: z.string().optional(),
  CONTACT_EMAIL: z.string().optional(),
  DESIGN_DIR: z.string().optional(),
  DIGEST_DATABASE_URL: z.string().optional(),
  DIGEST_DOMAIN: z.string().optional(),
  DIGEST_NAME: z.string().optional(),
  DIGEST_RUN_AT: timeOfDay.optional(),
  EMBED_ANCESTORS: z.string().optional(),
  FULLTEXT_ENABLED: z.string().optional(),
  FULLTEXT_FORK_DIR: z.string().optional(),
  FULLTEXT_PER_STORY: finiteNumber.optional(),
  GIT_SHA: z.string().optional(),
  GNEWS_RESOLVE_ENABLED: z.string().optional(),
  HEALTH_ALERT_EMAIL: z.string().optional(),
  HEALTH_ALERT_THRESHOLD: finiteNumber.optional(),
  HEALTHCHECK_PING_URL: z.string().optional(),
  HOMEPAGE_URL: z.string().optional(),
  KITCHEN_SINK_REMOVAL: z.string().optional(),
  PORT: finiteNumber.optional(),
  POSTHOG_HOST: z.string().optional(),
  POSTHOG_PROJECT_TOKEN: z.string().optional(),
  REPLAY_ADMIN_URL: z.string().url().optional(),
  RESEND_API_KEY: z.string().optional(),
  RESEND_AUDIENCE_ID: z.string().optional(),
  RESEND_BASE_URL: z.string().optional(),
  RESEND_FAKE_STATE: z.string().optional(),
  RESEND_FROM: z.string().optional(),
  RESEND_LIVE: z.string().optional(),
  SOURCE_URL: z.string().optional(),
  SOURCES_FILE: z.string().optional(),
  SUBSCRIBE_DOUBLE_OPT_IN: z.string().optional(),
  SUBSCRIBE_TOKEN_SECRET: z.string().optional(),
  TEMPLATES_DIR: z.string().optional(),
  TEMPORAL_ADDRESS: z.string().optional(),
  TEMPORAL_NAMESPACE: z.string().optional(),
  TEMPORAL_UI_URL: z.string().optional(),
  THREAD_LATEBIND: z.string().optional(),
  THREADS_ENABLED: z.string().optional(),
  GNEWS_RESOLVE_DEADLINE_S: secondsZeroOk.optional(),
  GNEWS_RESOLVE_DELAY_S: secondsZeroOk.optional(),
  GNEWS_RESOLVE_TIMEOUT_S: secondsPositive.optional(),
  HOLD_ALWAYS_THROUGH: isoDay.optional(),
  THREAD_DORMANT_AFTER: nonNegative(true).optional(),
  THREAD_LATEBIND_MAX_EXTRA: nonNegative(true).optional(),
  THREAD_LATEBIND_THRESHOLD: nonNegative(false).optional(),
});

export function envProblems(env: Record<string, string | undefined>): string[] {
  const parsed = EnvSchema.safeParse(env);
  if (parsed.success) return [];
  return parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message} (got '${env[String(i.path[0])] ?? ""}')`);
}

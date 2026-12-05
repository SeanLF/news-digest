import { readFileSync } from "node:fs";
import { notFetchedSources } from "../fetch/feeds.ts";
import { openDb, dbUrl } from "../store/db.ts";
import { recordUsage, type UsageRow } from "../store/usage.ts";
import { Context, heartbeat } from "@temporalio/activity";
import { ArtifactStore } from "../store/artifacts.ts";
import type { Activities } from "./index.ts";
import { assembleActivity } from "./assemble.ts";
import { attributeActivity } from "./attribute.ts";
import { clusterActivities } from "./cluster.ts";
import { coherenceActivity } from "./coherence.ts";
import { fulltextActivities } from "./fulltext.ts";
import { gnewsActivities } from "./gnews.ts";
import { linkDecoderFromEnv } from "./gnews-decode.ts";
import { preheaderActivity } from "./preheader.ts";
import { prepareActivity } from "./prepare.ts";
import { runActivities } from "./run.ts";
import { recapActivity } from "./recap.ts";
import { renderActivity } from "./render.ts";
import { envFrom, loadAssets } from "../render/render.ts";
import { repairActivity } from "./repair.ts";
import { MODEL_MAX_ATTEMPTS, OPS_MAX_ATTEMPTS, WEEKLY_RECAP_MAX_ATTEMPTS } from "../workflow/policy.ts";
import { healthcheck } from "../ops/healthcheck.ts";
import { opsActivities } from "./ops.ts";
import { weeklyRecapActivity } from "./weekly-recap.ts";
import { selectActivity } from "./select.ts";
import { writeActivities } from "./write.ts";
import { stubActivities } from "./stub.ts";
import { threadsActivities, threadsConfigFrom } from "./threads.ts";
import { resendClient } from "../mail/resend.ts";
import { broadcastActivities, type Mail } from "./broadcast.ts";
import { track } from "../telemetry.ts";
import { sourceNamesFrom } from "../gate/grounding-inputs.ts";
import { recordActivities } from "./record.ts";

export const DEFAULT_AGENTS_DIR = "/app/digest/agents";
const sourcesFile = (): string => process.env["SOURCES_FILE"] ?? "/app/sources.json";
const notFetched = (): Set<string> => notFetchedSources(JSON.parse(readFileSync(sourcesFile(), "utf8")));
const agentsDir = (): string => process.env["AGENTS_DIR"] ?? DEFAULT_AGENTS_DIR;
const renderAssets = () =>
  loadAssets({
    templates: process.env["TEMPLATES_DIR"] ?? "/app/digest/templates",
    design: process.env["DESIGN_DIR"] ?? "/app/design",
  });

const safeHeartbeat = () => {
  try {
    heartbeat();
  } catch {}
};
const safeSignal = (): AbortSignal | undefined => {
  try {
    return Context.current().cancellationSignal;
  } catch {
    return undefined;
  }
};

let resend: Mail | undefined;
const mailClient = (): Mail => (resend ??= resendClient(process.env["RESEND_API_KEY"] ?? "", { signal: safeSignal }));

export function workerActivities(): Activities {
  const store = new ArtifactStore(dbUrl());
  const usageDb = openDb(dbUrl());
  const hc = healthcheck(process.env);
  const deps = {
    store,
    agentsDir: agentsDir(),
    heartbeat: safeHeartbeat,
    signal: safeSignal,
    onUsage: (row: UsageRow) => recordUsage(usageDb, row),
    log: (m: string) => void hc.log(m),
  };
  return {
    ...stubActivities(),
    ...clusterActivities(deps),
    recap: recapActivity(deps),
    ...writeActivities(deps),
    select: selectActivity(deps),
    preheader: preheaderActivity(deps),
    coherence: coherenceActivity(deps),
    repair: repairActivity({ ...deps, maxAttempts: MODEL_MAX_ATTEMPTS }),
    attribute: attributeActivity(deps),
    assemble: assembleActivity({
      ...deps,
      removeUnsupported: (process.env["KITCHEN_SINK_REMOVAL"] ?? "true").toLowerCase() !== "false",
    }),
    ...fulltextActivities({
      store,
      notFetched: notFetched(),
      perStory: Number(process.env["FULLTEXT_PER_STORY"] ?? 3),
      enabled: !["0", "false", "no"].includes((process.env["FULLTEXT_ENABLED"] ?? "true").toLowerCase()),
    }),
    ...gnewsActivities({
      store,
      enabled: ["1", "true", "yes"].includes((process.env["GNEWS_RESOLVE_ENABLED"] ?? "true").toLowerCase()),
    }),
    ...linkDecoderFromEnv(process.env, { heartbeat: safeHeartbeat, signal: safeSignal }),
    render: renderActivity({ store, dbUrl: dbUrl(), assets: renderAssets(), env: envFrom(process.env) }),
    prepare: prepareActivity({ store, dbUrl: dbUrl() }),
    ...threadsActivities({
      ...deps,
      dbUrl: dbUrl(),
      config: threadsConfigFrom(process.env),
      maxAttempts: MODEL_MAX_ATTEMPTS,
    }),
    ...runActivities({ store, dbUrl: dbUrl(), sourcesFile: sourcesFile(), track }),
    weeklyRecap: weeklyRecapActivity({ ...deps, dbUrl: dbUrl(), maxAttempts: WEEKLY_RECAP_MAX_ATTEMPTS }),
    ...opsActivities({
      dbUrl: dbUrl(),
      env: process.env,
      maxAttempts: OPS_MAX_ATTEMPTS,
      healthcheck: hc,
      track,
      sourceNames: sourceNamesFrom(readFileSync(sourcesFile(), "utf8")),
    }),
    ...recordActivities({ store, dbUrl: dbUrl(), track }),
    ...broadcastActivities({
      store,
      dbUrl: dbUrl(),
      mail: mailClient,
      env: process.env,
      signal: safeSignal,
      heartbeat: safeHeartbeat,
    }),
  };
}

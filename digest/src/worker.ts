import { existsSync, writeFileSync } from "node:fs";
import { NativeConnection, Runtime, Worker, type WorkerOptions } from "@temporalio/worker";
import { workerActivities } from "./activities/real.ts";
import { deploymentOptions } from "./deployment.ts";
import { log } from "./log.ts";
import { envProblems } from "./contracts/env.ts";
import { operationsEnvWarning } from "./ops/env.ts";
import { temporalLogger } from "./temporal-logger.ts";
import { dbUrl } from "./store/db.ts";
import { TASK_QUEUE, temporalNamespace } from "./temporal-names.ts";
export const ALIVE_FILE = "/tmp/worker-alive";
export function touchWhileRunning(worker: Pick<Worker, "getState">, path = ALIVE_FILE, everyMs = 5_000): () => void {
  const timer = setInterval(() => {
    if (worker.getState() !== "RUNNING") return;
    try {
      writeFileSync(path, "");
    } catch {}
  }, everyMs);
  return () => clearInterval(timer);
}
export function workflowSource(
  moduleUrl: string,
  exists: (path: string) => boolean = existsSync,
): Pick<WorkerOptions, "workflowBundle"> | Pick<WorkerOptions, "workflowsPath"> {
  const codePath = new URL("./workflow-bundle.js", moduleUrl).pathname;
  if (exists(codePath)) return { workflowBundle: { codePath } };
  return { workflowsPath: new URL("./workflow/digest.workflow.ts", moduleUrl).pathname };
}
export async function runWorker(address = process.env["TEMPORAL_ADDRESS"] ?? "localhost:7233"): Promise<void> {
  const problems = envProblems(process.env);
  if (problems.length) {
    for (const p of problems) log.error(`ERROR environment: ${p}`);
    process.exit(1);
  }
  const warning = operationsEnvWarning(process.env);
  if (warning) log.warn(`WARN ${warning}`);
  dbUrl();
  const connection = await NativeConnection.connect({ address });
  const worker = await Worker.create({
    connection,
    namespace: temporalNamespace(),
    taskQueue: TASK_QUEUE,
    ...workflowSource(import.meta.url),
    activities: workerActivities(),
    workerDeploymentOptions: deploymentOptions(),
  });
  const stopTouching = touchWhileRunning(worker);
  try {
    await worker.run();
  } finally {
    stopTouching();
  }
}
if (import.meta.main) {
  Runtime.install({ logger: temporalLogger(log) });
  await runWorker();
}

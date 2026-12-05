import { connect } from "../client.ts";
import { deploymentOptions, setCurrentVersion, strandedRuns, waitingLine, waitingRuns } from "../deployment.ts";
import { TASK_QUEUE } from "../temporal-names.ts";

const { version } = deploymentOptions();
const client = await connect();
try {
  await setCurrentVersion(client, version.buildId, TASK_QUEUE);
} catch (e) {
  console.log(`not current: ${String(e)}`);
  try {
    const waiting = await waitingRuns(client);
    if (waiting.length) console.log(waitingLine(waiting));
  } catch (w) {
    console.log(`could not list the runs no worker has taken: ${String(w)}`);
  }
  process.exit(1);
}
console.log(`current version: ${version.deploymentName}:${version.buildId}`);
try {
  const stranded = await strandedRuns(client, version.buildId);
  for (const s of stranded) console.log(`stranded: ${s.workflowId} pinned to ${s.buildId}`);
  process.exitCode = stranded.length > 0 ? 2 : 0;
} catch (e) {
  console.log(`could not list the running digests: ${String(e)}`);
  process.exitCode = 3;
}

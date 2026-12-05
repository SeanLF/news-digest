import { connect } from "../client.ts";
import { missingPollers } from "../pollers.ts";
import { PYTHON_TASK_QUEUE } from "../workflow/policy.ts";

const queues = process.argv.length > 2 ? process.argv.slice(2) : [PYTHON_TASK_QUEUE];
const missing = await missingPollers(await connect(), queues);
for (const m of missing) console.log(`missing: ${m}`);
if (missing.length === 0) console.log(`pollers: ${queues.join(", ")} polled`);
process.exitCode = missing.length ? 1 : 0;

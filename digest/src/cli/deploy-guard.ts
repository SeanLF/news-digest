import { connect } from "../client.ts";
import { guard } from "../deploy-guard.ts";

const force = process.argv.includes("--force");
const problems = await guard(await connect());
for (const p of problems) console.log(`${force ? "deploying anyway (--force)" : "refused"}: ${p}`);
if (problems.length === 0) console.log("deploy-guard: no run in flight and none due within 25 min");
process.exitCode = problems.length && !force ? 1 : 0;

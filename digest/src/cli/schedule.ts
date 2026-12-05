import { connect, ensureSchedule, SCHEDULE_ID } from "../client.ts";
console.log(`${SCHEDULE_ID}: ${await ensureSchedule(await connect())}`);

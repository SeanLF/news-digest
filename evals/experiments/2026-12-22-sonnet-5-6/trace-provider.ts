// The replay provider, with the SDK's own session transcripts kept in data/ so a call's file reads can be counted.
process.env["CLAUDE_CONFIG_DIR"] = "/app/data/select-trace";
export { default } from "../../../digest/src/gate/replay-provider.ts";

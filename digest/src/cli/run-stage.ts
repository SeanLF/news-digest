import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { coherenceReportJsonSchema } from "../contracts/coherence.js";
import { citedFiles, draftIds, isCorpusFile } from "../activities/cited.js";
import { DRAFT_OUTPUT } from "../activities/coherence.js";
import type { Draft } from "../contracts/draft.js";
import { assertNoUrls } from "../contracts/ids.js";
import { parseAgentSpec } from "../runner/prompt.js";
import { runStage } from "../runner/run-stage.js";

export interface Invocation {
  agentPath: string;
  inputDir: string;
  today: string;
  schema?: "coherence";
  inlineCorpus: boolean;
}

export function buildInvocation(argv: string[]): Invocation {
  const get = (flag: string): string | undefined => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const agentPath = get("--agent");
  const inputDir = get("--input-dir");
  const today = get("--today");
  if (!agentPath) throw new Error("--agent is required");
  if (!inputDir) throw new Error("--input-dir is required");
  if (!today) throw new Error("--today is required");
  const schema = get("--schema");
  if (schema !== undefined && schema !== "coherence") throw new Error(`unknown schema ${schema}`);
  return { agentPath, inputDir, today, ...(schema ? { schema } : {}), inlineCorpus: argv.includes("--inline-corpus") };
}

export function inlineCorpus(inputDir: string): string {
  const read = (n: string): [string, string] => [n, readFileSync(join(inputDir, n), "utf8")];
  const names = readdirSync(inputDir);
  const draft = names.includes(DRAFT_OUTPUT) ? read(DRAFT_OUTPUT) : undefined;
  const files = names.filter(isCorpusFile).map(read);
  const cited = draft ? citedFiles(files, draftIds(JSON.parse(draft[1]) as Draft)) : files;
  const corpus = [...(draft ? [draft] : []), ...cited.toSorted(([a], [b]) => a.localeCompare(b))]
    .map(([n, t]) => `## ${n}\n\n${t}`)
    .join("\n\n");
  assertNoUrls(corpus);
  return corpus;
}

if (process.argv[1]?.endsWith("run-stage.js")) {
  const inv = buildInvocation(process.argv.slice(2));
  const spec = parseAgentSpec(readFileSync(inv.agentPath, "utf8"));
  const result = await runStage(
    spec,
    { userMessage: inv.inlineCorpus ? inlineCorpus(inv.inputDir) : "Begin.", inputDir: inv.inputDir },
    { today: inv.today, ...(inv.schema === "coherence" ? { outputSchema: coherenceReportJsonSchema() } : {}) },
  );
  process.stdout.write(JSON.stringify(result));
}

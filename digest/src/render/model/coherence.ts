import { assertNoUrls, scrubUrls } from "../../contracts/ids.ts";

export type CheckerShape = "inline-grep" | "read-loop";

export const DRAFT_FILE = "draft_selections.json";
const STEP_1 = "1. Use the Read tool to read these files:";
const STEP_2 = "2. For each story in draft_selections.json";
const WRITE_STEP = /3\. Use the Write tool to write the result to `[^`]*coherence_report\.json`\n/;
const TOOLS_RULE = "- DO NOT use Bash. Use Read and Write tools only.\n";
const REPLY_JSON = "**Reply with the JSON object and nothing else** -- no preamble, no code fence, no commentary.\n";
export function buildInlineGrepBody(body: string, inputDir: string): string {
  if (!body.includes(STEP_1) || !body.includes(STEP_2) || !WRITE_STEP.test(body) || !body.includes(TOOLS_RULE))
    throw new Error("coherence body drifted: an instruction step is not where buildInlineGrepBody expects");
  const step1 = `1. **Your input arrives in the next message, inline**: draft_selections.json, articles_1.csv (the cited articles), and article_fulltext.json. The same files are also on disk under \`${inputDir}/\`.\n`;
  let out = body.slice(0, body.indexOf(STEP_1)) + step1 + body.slice(body.indexOf(STEP_2));
  const step3 =
    "3. **Rule: before you FAIL a field, use the Grep tool (or Read) on the on-disk files to confirm the specific is absent from, or contradicted by, the story's cited sources.** A FAIL with no tool call behind it is not allowed; a PASS needs none.\n   " +
    REPLY_JSON;
  out = out.replace(WRITE_STEP, step3).replace(TOOLS_RULE, "- DO NOT use Bash or Write. Use Grep and Read only.\n");
  return out.replace("before writing that story's result", "before giving that story's result");
}

export function buildReadLoopBody(body: string): string {
  if (!WRITE_STEP.test(body) || !body.includes(TOOLS_RULE))
    throw new Error("coherence body drifted: the Write step or the tools rule is not where buildReadLoopBody expects");
  return body
    .replace(WRITE_STEP, "3. " + REPLY_JSON)
    .replace(TOOLS_RULE, "- DO NOT use Bash or Write. Use the Read tool only.\n")
    .replace("before writing that story's result", "before giving that story's result")
    .replaceAll("/app/data/claude_input/", "");
}

export function coherenceFiles(draftText: string, corpus: [string, string][]): [string, string][] {
  return [[DRAFT_FILE, draftText] as [string, string], ...corpus].map(([name, raw]) => {
    const text = scrubUrls(raw);
    assertNoUrls(text);
    return [name, text];
  });
}

export function coherenceMessage(shape: CheckerShape, dir: string, files: [string, string][], note?: string): string {
  const message =
    shape === "inline-grep"
      ? files.map(([name, text]) => `## ${name}\n\n${text}`).join("\n\n")
      : `The files are in your working directory, ${dir}. Begin.`;
  return message + (note ? `\n\nOperator note for this attempt: ${note}` : "");
}

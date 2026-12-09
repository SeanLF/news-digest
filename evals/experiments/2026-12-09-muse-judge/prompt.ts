import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { assertNoUrls, scrubUrls } from "/app/digest/src/contracts/ids.ts";
import { stripUrls } from "/app/digest/src/gate/judge-prompt.ts";

const RUBRIC = readFileSync("/app/digest/gate/rubric.md", "utf8");

export default function inlineJudgePrompt({ vars }: { vars: { inputs: string; digest: string } }): string {
  const files = readdirSync(vars.inputs)
    .sort()
    .map((f) => `### ${f}\n\n${scrubUrls(readFileSync(join(vars.inputs, f), "utf8"))}`)
    .join("\n\n");
  const prompt = `${RUBRIC.replaceAll("in your working directory", "below")}\n\nThe day's input files follow, one section per file; they are the whole of what the rubric calls the working directory.\n\n${files}\n\n## The digest\n\n${stripUrls(readFileSync(vars.digest, "utf8"))}`;
  assertNoUrls(prompt);
  return prompt;
}

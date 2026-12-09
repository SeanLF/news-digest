// Muse coherence experiment: production inline-grep coherence prompt, cited corpus inline, no Grep tool.
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { citedFiles, draftIds, isCorpusFile } from "../../../digest/src/activities/cited.ts";
import { buildInlineGrepBody, coherenceFiles, coherenceMessage } from "../../../digest/src/render/model/coherence.ts";
import { draftWithStoryIds } from "../../../digest/src/gate/checker-provider.ts";
import { parseAgentSpec, renderBody } from "../../../digest/src/runner/prompt.ts";

const DIR = "inline";

function replaceExact(body: string, oldText: string, newText: string): string {
  if (!body.includes(oldText)) throw new Error(`coherence body drifted: not found: ${oldText.slice(0, 60)}`);
  return body.replace(oldText, newText);
}

export default function inlineCoherencePrompt({ vars }: { vars: { draft: string; today?: string } }): string {
  const fixtureDir = dirname(vars.draft);
  const draftText = draftWithStoryIds(readFileSync(vars.draft, "utf8"));
  const corpus = citedFiles(
    readdirSync(fixtureDir)
      .filter(isCorpusFile)
      .map((n): [string, string] => [n, readFileSync(join(fixtureDir, n), "utf8")]),
    draftIds(JSON.parse(draftText)),
  );
  const spec = parseAgentSpec(
    readFileSync(fileURLToPath(new URL("../../../digest/agents/coherence.md", import.meta.url)), "utf8"),
  );
  let body = buildInlineGrepBody(spec.body, DIR);
  body = replaceExact(
    body,
    `1. **Your input arrives in the next message, inline**: draft_selections.json, articles_1.csv (the cited articles), and article_fulltext.json. The same files are also on disk under \`${DIR}/\`.`,
    `1. **Your input is inline in this prompt**: draft_selections.json, articles_1.csv (the cited articles), and article_fulltext.json.`,
  );
  body = replaceExact(
    body,
    `3. **Rule: before you FAIL a field, use the Grep tool (or Read) on the on-disk files to confirm the specific is absent from, or contradicted by, the story's cited sources.** A FAIL with no tool call behind it is not allowed; a PASS needs none.`,
    `3. **Rule: before you FAIL a field, search the inline files in this prompt to confirm the specific is absent from, or contradicted by, the story's cited sources.** A FAIL with no such check behind it is not allowed; a PASS needs none.`,
  );
  body = replaceExact(
    body,
    `- DO NOT use Bash or Write. Use Grep and Read only.\n`,
    `- You have no tools; the files are inline in this prompt.\n`,
  );
  if (body.includes("Grep")) throw new Error("coherence body drifted: Grep remains after inline replacements");
  const files = coherenceFiles(draftText, corpus);
  return `${renderBody(body, vars.today ?? "2026-08-28")}\n\n${coherenceMessage("inline-grep", DIR, files)}`;
}

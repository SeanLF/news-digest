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

type Vars = { vars: { draft: string; today?: string } };

const WIM_OLD = 'a statistic is NEVER "background knowledge".';
const WIM_NEW = `${WIM_OLD} A sentence that only reports a fact -- where, when, or by whom something was said, announced or done -- is a factual claim, never analysis, even inside why_it_matters.`;
const EVIDENCE_ANCHOR = "- The only pass-when-unsure case:";
const EVIDENCE_NEW = `- Before you FAIL a field, name in its reason the specific and the cited article_ids you checked, and quote the cited sentence that contradicts it, or say it is absent from all of them. A paraphrase or compression of a cited sentence is not a failure.\n${EVIDENCE_ANCHOR}`;

const wim = (b: string) => replaceExact(b, WIM_OLD, WIM_NEW);
const evidence = (b: string) => replaceExact(b, EVIDENCE_ANCHOR, EVIDENCE_NEW);

export const vWim = (c: Vars) => build(c, wim);
export const vEvidence = (c: Vars) => build(c, evidence);
export const vBoth = (c: Vars) => build(c, (b) => evidence(wim(b)));

export default function inlineCoherencePrompt(c: Vars): string {
  return build(c, (b) => b);
}

function build({ vars }: Vars, patch: (body: string) => string): string {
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
  let body = buildInlineGrepBody(patch(spec.body), DIR);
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

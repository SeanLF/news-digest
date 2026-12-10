import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { findDataDir, loadRun } from "./paths.ts";

export default function judgePrompt({ vars }: { vars: { run: number | string; key: string } }): string {
  const dir = findDataDir(dirname(fileURLToPath(import.meta.url)));
  const data = loadRun(dir, vars.run);
  const story = data.stories.find((s) => s.key === vars.key);
  if (!story) throw new Error(`run ${vars.run} has no story ${vars.key}`);
  const lines = data.headlines.map((h) => `${h.line}. ${h.date} | ${h.tier}: ${h.text}`).join("\n");
  const entities = story.tags.entities.join(", ") || "(none)";
  const keywords = story.tags.keywords.join(", ") || "(none)";
  const primary = story.tags.primary_event || "(none)";
  return [
    "You are matching past digest headlines to one of today's stories.",
    "",
    "A past headline is relevant only if it reports the same continuing story as today's story: the same event or its direct developments.",
    "It is not enough that a past headline is about the same country, the same topic, the same organisation, or the same people in a different event.",
    "",
    `Return only JSON of the form {"same_story_lines": [n, ...]}, where each n is the number of a relevant past headline below. Use an empty array if none are relevant. Return no other text.`,
    "",
    "Today's story",
    "",
    `Headline: ${story.headline}`,
    `Summary: ${story.summary}`,
    "",
    "Tags:",
    `- entities: ${entities}`,
    `- keywords: ${keywords}`,
    `- primary_event: ${primary}`,
    "",
    "Past headlines",
    "",
    lines,
    "",
  ].join("\n");
}

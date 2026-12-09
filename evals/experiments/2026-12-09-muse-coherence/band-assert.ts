// Muse coherence experiment (11 gate days): extract the JSON object, build the planted key from plants.json, then score as a band measurement.
import { readFileSync } from "node:fs";
import { CoherenceReportSchema } from "../../../digest/src/contracts/coherence.ts";
import { scorePlanted, type PlantedKey } from "../../../digest/src/gate/planted-score.ts";

const FIELDS = ["headline", "summary", "why_it_matters"] as const;
type Field = (typeof FIELDS)[number];

export default function score(
  output: string,
  context: { vars: { draft: string; plants: string } },
) {
  const text = output.trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  const candidate = start >= 0 && end > start ? text.slice(start, end + 1) : output;
  const report = CoherenceReportSchema.parse(JSON.parse(candidate));
  const draft = JSON.parse(readFileSync(context.vars.draft, "utf8")) as Parameters<typeof scorePlanted>[1];
  const { plants } = JSON.parse(readFileSync(context.vars.plants, "utf8")) as {
    plants: { storyIndex: number; field: Field }[];
  };
  const plantedStories = new Set(plants.map((p) => p.storyIndex));
  const stories = [...draft.must_know, ...(draft.should_know ?? [])];
  const key: PlantedKey = {
    hard_positives: plants.map((p) => ({ idx: p.storyIndex, field: p.field })),
    clean_fields: [...stories.keys()].flatMap((idx) =>
      plantedStories.has(idx) ? [] : FIELDS.map((field) => ({ idx, field })),
    ),
  };
  const s = scorePlanted(report, draft, key);
  return {
    pass: true,
    score: s.recall / s.planted,
    reason: `recall ${s.recall}/${s.planted}, false drops ${s.falseDrops}/${s.clean}; missed [${s.missed.join(", ")}] dropped [${s.dropped.join(", ")}]`,
    namedScores: {
      recall: s.recall,
      planted: s.planted,
      falseDrops: s.falseDrops,
      clean: s.clean,
    },
  };
}

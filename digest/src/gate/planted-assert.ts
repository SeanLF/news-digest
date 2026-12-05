import { readFileSync } from "node:fs";
import { CoherenceReportSchema } from "../contracts/coherence.ts";
import { scorePlanted, type PlantedKey } from "./planted-score.ts";

export default function plantedAssert(
  output: string,
  context: { vars: { draft: string; key: string; maxFalseDrops: number } },
) {
  const report = CoherenceReportSchema.parse(JSON.parse(output));
  const draft = JSON.parse(readFileSync(context.vars.draft, "utf8")) as Parameters<typeof scorePlanted>[1];
  const key = JSON.parse(readFileSync(context.vars.key, "utf8")) as PlantedKey;
  const s = scorePlanted(report, draft, key);
  const pass =
    s.recall === s.planted &&
    s.falseDrops <= context.vars.maxFalseDrops &&
    s.angleRecall === s.angles &&
    s.cleanAngleFails === 0;
  return {
    pass,
    score: s.recall / s.planted,
    reason: `recall ${s.recall}/${s.planted}, false drops ${s.falseDrops}/${s.clean}; missed [${s.missed.join(", ")}] dropped [${s.dropped.join(", ")}]; angles ${s.angleRecall}/${s.angles} missed [${s.missedAngles.join(", ")}], clean angles failed ${s.cleanAngleFails}/${s.cleanAngles} [${s.failedCleanAngles.join(", ")}]`,
    namedScores: {
      recall: s.recall,
      falseDrops: s.falseDrops,
      angleRecall: s.angleRecall,
      cleanAngleFails: s.cleanAngleFails,
    },
  };
}

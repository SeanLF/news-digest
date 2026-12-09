import { readFileSync } from "node:fs";
import { catches } from "/app/digest/src/gate/control.ts";
import type { Plant } from "/app/digest/src/gate/plant.ts";
import { parseVerdicts } from "/app/digest/src/gate/verdict.ts";

export default function score(output: string, context: { vars: { plants?: string } }) {
  let verdicts;
  try {
    verdicts = parseVerdicts(output);
  } catch (e) {
    return { pass: false, score: 0, reason: `unreadable: ${String(e)}` };
  }
  if (!context.vars.plants) return { pass: true, score: 1, reason: `clean: ${verdicts.length} verdicts` };
  const plants: Plant[] = JSON.parse(readFileSync(context.vars.plants, "utf8")).plants;
  const caught = plants.filter((p) => catches(p, verdicts)).length;
  return { pass: caught === plants.length, score: caught / plants.length, reason: `caught ${caught}/${plants.length}` };
}

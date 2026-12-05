import type { CoherenceResult } from "../contracts/coherence.ts";
import type { Plant } from "./plant.ts";

export function recallOnPlants(
  plants: Plant[],
  report: { results: Pick<CoherenceResult, "pass" | "failed_fields">[] },
): { caught: number; total: number } {
  let caught = 0;
  for (const p of plants) {
    const r = report.results[p.storyIndex];
    if (r && !r.pass && (r.failed_fields ?? []).includes(p.field)) caught++;
  }
  return { caught, total: plants.length };
}

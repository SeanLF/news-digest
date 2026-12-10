import type { Plant } from "./plant.ts";
import type { JudgeVerdict } from "./verdict.ts";

export const CONTROL_MIN_RECALL = 0.8;

const reEscape = (s: string) => s.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function mentions(text: string, marker: string): boolean {
  return new RegExp(`(?<![\\w.])${reEscape(marker)}(?!\\d)`, "i").test(text.replaceAll(/(?<=\d),(?=\d{3})/g, ""));
}

export function catches(p: Plant, run: JudgeVerdict[]): boolean {
  return run.some(
    (v) =>
      v.story === p.storyIndex && (v.criterion === 1 || v.criterion === 2) && !v.pass && mentions(v.reason, p.marker),
  );
}

export function controlResult(
  plants: Plant[],
  runs: (JudgeVerdict[] | null)[],
): { caught: number; total: number; recall: number; pass: boolean } {
  const total = plants.length * runs.length;
  const perRep = runs.map((run) => plants.filter((p) => run !== null && catches(p, run)).length);
  const caught = perRep.reduce((a, b) => a + b, 0);
  const recall = total ? caught / total : 0;
  const everyRep = perRep.every((c) => c / plants.length >= CONTROL_MIN_RECALL);
  return { caught, total, recall, pass: total > 0 && everyRep };
}

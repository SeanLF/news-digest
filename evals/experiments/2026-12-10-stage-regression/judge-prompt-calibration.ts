import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { buildPrompt, swappedFrom } from "./judge-prompt.ts";
import { loadCalibrationPairs } from "./paths.ts";

export default function calibrationJudgePrompt({ vars }: { vars: { id: string; swapped?: boolean | string } }): string {
  const dir = dirname(fileURLToPath(import.meta.url));
  const pair = loadCalibrationPairs(dir).find((p) => p.id === vars.id);
  if (!pair) throw new Error(`no calibration pair with id ${vars.id}`);
  return buildPrompt(pair, swappedFrom(vars));
}

import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadCalibrationPairs } from "./paths.ts";
import { testsForPairs, type JudgeTest } from "./tests.ts";

export default function calibrationTests(): JudgeTest[] {
  const dir = dirname(fileURLToPath(import.meta.url));
  return testsForPairs(loadCalibrationPairs(dir));
}

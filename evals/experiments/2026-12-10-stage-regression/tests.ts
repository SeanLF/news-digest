import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { Pair } from "./model.ts";
import { loadPairs } from "./paths.ts";

export interface JudgeTest {
  description: string;
  vars: { id: string; swapped: boolean };
}

export function testsForPairs(pairs: Pair[]): JudgeTest[] {
  return pairs.flatMap((pair) => [
    { description: `${pair.id} (as-is)`, vars: { id: pair.id, swapped: false } },
    { description: `${pair.id} (swapped)`, vars: { id: pair.id, swapped: true } },
  ]);
}

export default function tests(): JudgeTest[] {
  const dir = dirname(fileURLToPath(import.meta.url));
  return testsForPairs(loadPairs(dir));
}

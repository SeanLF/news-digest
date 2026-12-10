import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Pair } from "./model.ts";

export function mainCheckoutDir(startDir: string): string {
  const marker = "/.claude/worktrees/";
  const at = startDir.indexOf(marker);
  if (at >= 0) return startDir.slice(0, at);
  let dir = startDir;
  for (;;) {
    if (existsSync(join(dir, "bin/psql"))) return dir;
    const parent = resolve(dir, "..");
    if (parent === dir) return resolve(startDir, "../../..");
    dir = parent;
  }
}

export function dataDirCandidates(startDir: string): string[] {
  const raw = [
    process.env["STAGE_REGRESSION_DATA_DIR"],
    process.env["STAGE_REGRESSION_DATA"],
    "/app/data/stage-regression",
    join(mainCheckoutDir(startDir), "data/stage-regression"),
    resolve(startDir, "../../../data/stage-regression"),
    resolve(process.cwd(), "../data/stage-regression"),
    resolve(process.cwd(), "data/stage-regression"),
    resolve(process.cwd(), "../../data/stage-regression"),
  ];
  return [...new Set(raw.filter((v): v is string => Boolean(v)))];
}

export function exportDataDir(startDir: string): string {
  const env = process.env["STAGE_REGRESSION_DATA_DIR"] ?? process.env["STAGE_REGRESSION_DATA"];
  if (env) return env;
  return join(mainCheckoutDir(startDir), "data/stage-regression");
}

export function findDataDir(startDir: string): string {
  for (const dir of dataDirCandidates(startDir)) {
    if (existsSync(join(dir, "pairs.json"))) return dir;
  }
  throw new Error(`stage-regression pairs.json not found; tried: ${dataDirCandidates(startDir).join(", ")}`);
}

export function pairsPath(startDir: string): string {
  return join(exportDataDir(startDir), "pairs.json");
}

export function loadPairs(startDir: string): Pair[] {
  return JSON.parse(readFileSync(join(findDataDir(startDir), "pairs.json"), "utf8")) as Pair[];
}

export function loadPairsFrom(path: string): Pair[] {
  return JSON.parse(readFileSync(path, "utf8")) as Pair[];
}

export function calibrationPairsPath(startDir: string): string {
  return join(exportDataDir(startDir), "calibration-pairs.json");
}

export function loadCalibrationPairs(startDir: string): Pair[] {
  for (const dir of dataDirCandidates(startDir)) {
    if (existsSync(join(dir, "calibration-pairs.json"))) return loadPairsFrom(join(dir, "calibration-pairs.json"));
  }
  throw new Error(`stage-regression calibration-pairs.json not found; tried: ${dataDirCandidates(startDir).join(", ")}`);
}

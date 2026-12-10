import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { RunData } from "./filters.ts";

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
    process.env["WRITE_HEADLINES_DATA_DIR"],
    process.env["WRITE_HEADLINES_DATA"],
    "/app/data/write-headlines",
    join(mainCheckoutDir(startDir), "data/write-headlines"),
    resolve(startDir, "../../../data/write-headlines"),
    resolve(process.cwd(), "../data/write-headlines"),
    resolve(process.cwd(), "data/write-headlines"),
    resolve(process.cwd(), "../../data/write-headlines"),
  ];
  return [...new Set(raw.filter((v): v is string => Boolean(v)))];
}

export function findDataDir(startDir: string): string {
  for (const dir of dataDirCandidates(startDir)) {
    try {
      if (readdirSync(dir).some((f) => /^run-\d+\.json$/.test(f))) return dir;
    } catch {
      continue;
    }
  }
  throw new Error(`write-headlines data dir not found; tried: ${dataDirCandidates(startDir).join(", ")}`);
}

export function exportDataDir(startDir: string): string {
  const env = process.env["WRITE_HEADLINES_DATA_DIR"] ?? process.env["WRITE_HEADLINES_DATA"];
  if (env) return env;
  return join(mainCheckoutDir(startDir), "data/write-headlines");
}

export function loadRun(dir: string, run: number | string): RunData {
  return JSON.parse(readFileSync(join(dir, `run-${run}.json`), "utf8")) as RunData;
}

export function listRuns(dir: string): RunData[] {
  return readdirSync(dir)
    .filter((f) => /^run-\d+\.json$/.test(f))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as RunData);
}

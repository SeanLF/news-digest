import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { FILTERS, keptLines, type RunData } from "./filters.ts";
import { parseSameStoryLines } from "./judge-parse.ts";
import { findDataDir, listRuns } from "./paths.ts";

const DIR = dirname(fileURLToPath(import.meta.url));

interface Group {
  run: number;
  key: string;
  reps: number;
  parseable: number;
  unparseable: number;
  counts: Map<number, number>;
}

function rowsOf(data: unknown): Record<string, unknown>[] {
  if (Array.isArray(data)) return data as Record<string, unknown>[];
  const d = data as Record<string, unknown> | null;
  const results = d?.["results"] as Record<string, unknown> | undefined;
  if (Array.isArray(results?.["results"])) return results["results"] as Record<string, unknown>[];
  if (Array.isArray(results)) return results as unknown as Record<string, unknown>[];
  if (Array.isArray(d?.["result"])) return d["result"] as Record<string, unknown>[];
  throw new Error("promptfoo output: no results array found");
}

function varsOf(row: Record<string, unknown>): { run: number | string; key: string } | undefined {
  const vars = (row["vars"] ?? (row["test"] as Record<string, unknown> | undefined)?.["vars"]) as
    | Record<string, unknown>
    | undefined;
  if (!vars) return undefined;
  const run = vars["run"];
  const key = vars["key"];
  if ((typeof run !== "number" && typeof run !== "string") || typeof key !== "string") return undefined;
  return { run, key };
}

function outputOf(row: Record<string, unknown>): unknown {
  if (typeof row["output"] === "string") return row["output"];
  const response = row["response"] as Record<string, unknown> | string | undefined;
  if (typeof response === "string") return response;
  if (response && typeof response["output"] === "string") return response["output"];
  const outputs = row["outputs"] as Record<string, unknown>[] | undefined;
  if (Array.isArray(outputs) && typeof outputs[0]?.["output"] === "string") return outputs[0]["output"];
  return undefined;
}

function main(argv: string[]): void {
  const outputPath = argv[2];
  if (!outputPath) throw new Error("usage: node score.ts <promptfoo-output.json> [data-dir]");
  const dataDir = argv[3] ? resolve(argv[3]) : findDataDir(DIR);
  const runs = new Map<number, RunData>(listRuns(dataDir).map((r) => [r.run, r]));
  const rows = rowsOf(JSON.parse(readFileSync(outputPath, "utf8")));
  const groups = new Map<string, Group>();
  let totalUnparseable = 0;
  let totalParseable = 0;
  let skipped = 0;
  for (const row of rows) {
    const vars = varsOf(row);
    if (!vars) {
      skipped++;
      continue;
    }
    const runNum = Number(vars.run);
    const id = `${runNum}|${vars.key}`;
    let g = groups.get(id);
    if (!g) {
      g = { run: runNum, key: vars.key, reps: 0, parseable: 0, unparseable: 0, counts: new Map() };
      groups.set(id, g);
    }
    g.reps++;
    const lines = parseSameStoryLines(outputOf(row));
    if (lines === undefined) {
      g.unparseable++;
      totalUnparseable++;
    } else {
      g.parseable++;
      totalParseable++;
      for (const line of new Set(lines)) g.counts.set(line, (g.counts.get(line) ?? 0) + 1);
    }
  }
  const unparseableByStory = [...groups.values()]
    .filter((g) => g.unparseable > 0)
    .map((g) => `run ${g.run} ${g.key}: ${g.unparseable}/${g.reps}`);
  const evaluated: { run: RunData; storyKey: string; relevant: Set<number> }[] = [];
  const unknown: string[] = [];
  for (const g of groups.values()) {
    const run = runs.get(g.run);
    const story = run?.stories.find((s) => s.key === g.key);
    if (!run || !story) {
      unknown.push(`run ${g.run} ${g.key}`);
      continue;
    }
    const relevant = new Set<number>([...g.counts.entries()].filter(([, n]) => n >= 2).map(([line]) => line));
    evaluated.push({ run, storyKey: g.key, relevant });
  }
  if (evaluated.length === 0) throw new Error("no (run, story) in promptfoo output matched the exported data");
  console.log(
    `rows: ${rows.length} (parseable ${totalParseable}, unparseable ${totalUnparseable}${skipped ? `, skipped-no-vars ${skipped}` : ""})`,
  );
  if (unparseableByStory.length) console.log(`unparseable by story: ${unparseableByStory.join("; ")}`);
  if (unknown.length) console.log(`unknown (run, story) not in data: ${unknown.join("; ")}`);
  console.log(`stories evaluated: ${evaluated.length} (relevant = marked in >= 2 reps)`);
  console.log("");
  console.log("filter    meanKept  pctKept  relevantDropped  storiesLosing>=1  qualifies");
  let candidate: string | undefined;
  let candidateMean = Infinity;
  for (const filter of FILTERS) {
    let totalKept = 0;
    let totalPossible = 0;
    let dropped = 0;
    let losing = 0;
    for (const e of evaluated) {
      const story = e.run.stories.find((s) => s.key === e.storyKey)!;
      const kept = keptLines(e.run, story, filter);
      totalKept += kept.size;
      totalPossible += e.run.headlines.length;
      const lost = [...e.relevant].filter((line) => !kept.has(line));
      dropped += lost.length;
      if (lost.length > 0) losing++;
    }
    const meanKept = totalKept / evaluated.length;
    const pct = totalPossible ? (100 * totalKept) / totalPossible : 0;
    const qualifies = dropped === 0;
    if (qualifies && meanKept < candidateMean) {
      candidateMean = meanKept;
      candidate = filter;
    }
    console.log(
      `${filter.padEnd(9)} ${meanKept.toFixed(2).padStart(8)}  ${pct.toFixed(1).padStart(6)}%  ${String(dropped).padStart(15)}  ${String(losing).padStart(16)}  ${qualifies ? "yes" : "no"}`,
    );
  }
  console.log("");
  console.log(candidate ? `candidate (fewest kept among qualifying): ${candidate}` : "candidate: none (no filter qualifies)");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv);

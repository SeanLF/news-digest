import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseJudgeOutput } from "./judge-parse.ts";
import type { JudgeDefect, Outcome, Pair, Side } from "./model.ts";
import { findDataDir, loadPairsFrom } from "./paths.ts";
import { swappedFrom } from "./judge-prompt.ts";

export interface PairJudgement {
  outcome: Outcome;
  defects: JudgeDefect[];
}

export interface ForOpusEntry {
  id: string;
  mode: string;
  run: number;
  a: string;
  b: string;
  newIs: "A" | "B";
  context: string;
  defects: JudgeDefect[];
}

export function outcomeFor(verdict: Side | "equal", newIs: "A" | "B", swapped: boolean): Outcome {
  if (verdict === "equal") return "equal";
  const presentedWinnerIsPairA = (verdict === "A" && !swapped) || (verdict === "B" && swapped);
  const winnerSide: Side = presentedWinnerIsPairA ? "A" : "B";
  return winnerSide === newIs ? "new" : "prod";
}

export function defectSideInPair(side: Side, swapped: boolean): Side {
  if (!swapped) return side;
  return side === "A" ? "B" : "A";
}

export function isTie(outcomes: Outcome[]): boolean {
  if (!outcomes.length) return false;
  const counts = new Map<Outcome, number>();
  for (const o of outcomes) counts.set(o, (counts.get(o) ?? 0) + 1);
  const top = Math.max(...counts.values());
  return [...counts.values()].filter((n) => n === top).length > 1;
}

export function majorityOutcome(outcomes: Outcome[]): Outcome | undefined {
  if (!outcomes.length) return undefined;
  if (isTie(outcomes)) return "equal";
  const counts = new Map<Outcome, number>();
  for (const o of outcomes) counts.set(o, (counts.get(o) ?? 0) + 1);
  return [...counts.entries()].sort((x, y) => y[1] - x[1])[0]?.[0];
}

export function selectForOpus(
  pairs: Pair[],
  judgements: ReadonlyMap<string, PairJudgement>,
): ForOpusEntry[] {
  const out: ForOpusEntry[] = [];
  for (const pair of pairs) {
    const judgement = judgements.get(pair.id);
    if (!judgement || judgement.outcome !== "prod") continue;
    const seen = new Set<string>();
    const defects: JudgeDefect[] = [];
    for (const d of judgement.defects) {
      if (d.side !== pair.newIs) continue;
      const key = `${d.side}|${d.kind}|${d.detail}`;
      if (seen.has(key)) continue;
      seen.add(key);
      defects.push(d);
    }
    if (!defects.length) continue;
    out.push({
      id: pair.id,
      mode: pair.mode,
      run: pair.run,
      a: pair.a,
      b: pair.b,
      newIs: pair.newIs,
      context: pair.context,
      defects,
    });
  }
  return out;
}

export interface ModeStats {
  mode: string;
  pairs: number;
  runs: number;
  newWins: number;
  prodWins: number;
  equal: number;
  ties: number;
  unparseable: number;
  newOrEqualRate: number;
}

export function summariseModes(
  pairs: Pair[],
  judgements: ReadonlyMap<string, PairJudgement>,
  unparseableById: ReadonlyMap<string, number>,
): ModeStats[] {
  const byMode = new Map<string, ModeStats>();
  const ensure = (mode: string): ModeStats => {
    let s = byMode.get(mode);
    if (!s) {
      s = { mode, pairs: 0, runs: 0, newWins: 0, prodWins: 0, equal: 0, ties: 0, unparseable: 0, newOrEqualRate: 0 };
      byMode.set(mode, s);
    }
    return s;
  };
  const runsByMode = new Map<string, Set<number>>();
  for (const pair of pairs) {
    const s = byMode.get(pair.mode) ?? ensure(pair.mode);
    s.unparseable += unparseableById.get(pair.id) ?? 0;
    const judgement = judgements.get(pair.id);
    if (!judgement) continue;
    s.pairs++;
    const runs = runsByMode.get(pair.mode) ?? new Set<number>();
    runs.add(pair.run);
    runsByMode.set(pair.mode, runs);
    if (judgement.outcome === "new") s.newWins++;
    else if (judgement.outcome === "prod") s.prodWins++;
    else s.equal++;
  }
  for (const s of byMode.values()) {
    s.runs = runsByMode.get(s.mode)?.size ?? 0;
    s.newOrEqualRate = s.pairs ? (s.newWins + s.equal) / s.pairs : 0;
  }
  return [...byMode.values()].sort((x, y) => x.mode.localeCompare(y.mode));
}

export function rowsOf(data: unknown): Record<string, unknown>[] {
  if (Array.isArray(data)) return data.filter((r): r is Record<string, unknown> => !!r && typeof r === "object");
  if (!data || typeof data !== "object") return [];
  const d = data as Record<string, unknown>;
  const results = d["results"];
  if (results && typeof results === "object" && !Array.isArray(results)) {
    const inner = (results as Record<string, unknown>)["results"];
    if (Array.isArray(inner)) return inner as Record<string, unknown>[];
  }
  if (Array.isArray(results)) return results as Record<string, unknown>[];
  if (Array.isArray(d["result"])) return d["result"] as Record<string, unknown>[];
  throw new Error("promptfoo output: no results array found");
}

function varsOf(row: Record<string, unknown>): Record<string, unknown> | undefined {
  const vars = row["vars"] ?? (row["testCase"] as Record<string, unknown> | undefined)?.["vars"] ?? (row["test"] as Record<string, unknown> | undefined)?.["vars"];
  return vars && typeof vars === "object" && !Array.isArray(vars) ? (vars as Record<string, unknown>) : undefined;
}

function outputOf(row: Record<string, unknown>): unknown {
  if (typeof row["output"] === "string") return row["output"];
  const response = row["response"];
  if (typeof response === "string") return response;
  if (response && typeof response === "object" && typeof (response as Record<string, unknown>)["output"] === "string")
    return (response as Record<string, unknown>)["output"];
  const outputs = row["outputs"];
  if (Array.isArray(outputs) && outputs[0] && typeof outputs[0] === "object") {
    const first = outputs[0] as Record<string, unknown>;
    if (typeof first["output"] === "string") return first["output"];
    if (first["response"] && typeof first["response"] === "object") {
      const r = first["response"] as Record<string, unknown>;
      if (typeof r["output"] === "string") return r["output"];
    }
  }
  return undefined;
}

export function collectJudgements(
  rows: Record<string, unknown>[],
  pairsById: ReadonlyMap<string, Pair>,
): {
  outcomesById: Map<string, Outcome[]>;
  defectsById: Map<string, JudgeDefect[]>;
  unparseableById: Map<string, number>;
  unparseable: number;
  parseable: number;
  skippedNoVars: number;
  unknownIds: number;
} {
  const outcomesById = new Map<string, Outcome[]>();
  const defectsById = new Map<string, JudgeDefect[]>();
  const unparseableById = new Map<string, number>();
  let unparseable = 0;
  let parseable = 0;
  let skippedNoVars = 0;
  let unknownIds = 0;
  for (const row of rows) {
    const vars = varsOf(row);
    const id = vars?.["id"];
    if (typeof id !== "string" || !id) {
      skippedNoVars++;
      continue;
    }
    const pair = pairsById.get(id);
    if (!pair) {
      unknownIds++;
      continue;
    }
    const swapped = swappedFrom(vars as { swapped?: boolean | string });
    const parsed = parseJudgeOutput(outputOf(row));
    if (!parsed) {
      unparseable++;
      unparseableById.set(id, (unparseableById.get(id) ?? 0) + 1);
      continue;
    }
    parseable++;
    const outcome = outcomeFor(parsed.verdict, pair.newIs, swapped);
    outcomesById.set(id, [...(outcomesById.get(id) ?? []), outcome]);
    const defects = defectsById.get(id) ?? [];
    for (const d of parsed.defects) defects.push({ ...d, side: defectSideInPair(d.side, swapped) });
    defectsById.set(id, defects);
  }
  return { outcomesById, defectsById, unparseableById, unparseable, parseable, skippedNoVars, unknownIds };
}

function main(argv: string[]): void {
  const args = argv.slice(2);
  let pairsPathArg: string | undefined;
  let dataDirArg: string | undefined;
  const files: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--pairs" && args[i + 1]) pairsPathArg = args[++i];
    else if (a.startsWith("--pairs=")) pairsPathArg = a.slice("--pairs=".length);
    else if (a === "--data-dir" && args[i + 1]) dataDirArg = args[++i];
    else if (a.startsWith("--data-dir=")) dataDirArg = a.slice("--data-dir=".length);
    else if (!a.startsWith("-")) files.push(a);
  }
  if (!files.length) throw new Error("usage: node score.ts <promptfoo-output.json> [...] [--pairs <pairs.json>] [--data-dir <dir>]");
  const dir = dirname(fileURLToPath(import.meta.url));
  const dataDir = dataDirArg ? resolve(dataDirArg) : findDataDir(dir);
  const pairsFile = pairsPathArg ? resolve(pairsPathArg) : join(dataDir, "pairs.json");
  const pairs = loadPairsFrom(pairsFile);
  const pairsById = new Map(pairs.map((p) => [p.id, p]));

  const outcomesById = new Map<string, Outcome[]>();
  const defectsById = new Map<string, JudgeDefect[]>();
  const unparseableById = new Map<string, number>();
  let totalRows = 0;
  let parseable = 0;
  let unparseable = 0;
  let skippedNoVars = 0;
  let unknownIds = 0;
  for (const f of files) {
    const rows = rowsOf(JSON.parse(readFileSync(f, "utf8")) as unknown);
    totalRows += rows.length;
    const collected = collectJudgements(rows, pairsById);
    parseable += collected.parseable;
    unparseable += collected.unparseable;
    skippedNoVars += collected.skippedNoVars;
    unknownIds += collected.unknownIds;
    for (const [id, list] of collected.outcomesById) outcomesById.set(id, [...(outcomesById.get(id) ?? []), ...list]);
    for (const [id, list] of collected.defectsById) defectsById.set(id, [...(defectsById.get(id) ?? []), ...list]);
    for (const [id, n] of collected.unparseableById) unparseableById.set(id, (unparseableById.get(id) ?? 0) + n);
  }

  const judgements = new Map<string, PairJudgement>();
  const tieIds = new Set<string>();
  for (const [id, outcomes] of outcomesById) {
    const outcome = majorityOutcome(outcomes);
    if (outcome === undefined) continue;
    if (isTie(outcomes)) tieIds.add(id);
    judgements.set(id, { outcome, defects: defectsById.get(id) ?? [] });
  }

  const stats = summariseModes(pairs, judgements, unparseableById);
  for (const s of stats) {
    s.ties = pairs.filter((p) => p.mode === s.mode && tieIds.has(p.id)).length;
  }

  console.log(`rows: ${totalRows} (parseable ${parseable}, unparseable ${unparseable}${skippedNoVars ? `, skipped-no-id ${skippedNoVars}` : ""}${unknownIds ? `, unknown-pair ${unknownIds}` : ""})`);
  console.log("mode       pairs  runs  new-wins  prod-wins  equal  (new+equal)/pairs  unparseable  ties");
  for (const s of stats) {
    const pct = `${((s.newOrEqualRate * 100).toFixed(1))}%`;
    console.log(
      `${s.mode.padEnd(10)} ${String(s.pairs).padStart(5)}  ${String(s.runs).padStart(4)}  ${String(s.newWins).padStart(8)}  ${String(s.prodWins).padStart(9)}  ${String(s.equal).padStart(5)}  ${pct.padStart(19)}  ${String(s.unparseable).padStart(11)}  ${String(s.ties).padStart(4)}`,
    );
  }
  for (const s of stats) {
    if (s.unparseable) console.log(`unparseable ${s.mode}: ${s.unparseable}`);
  }
  const totalPairs = stats.reduce((n, s) => n + s.pairs, 0);
  const unevaluated = pairs.length - totalPairs;
  if (unevaluated > 0) console.log(`pairs with no parseable judgement: ${unevaluated} (excluded from denominators)`);

  const forOpus = selectForOpus(pairs, judgements);
  const opusPath = join(dirname(pairsFile), "for-opus.json");
  writeFileSync(opusPath, `${JSON.stringify(forOpus, null, 2)}\n`);
  console.log(`for-opus: ${forOpus.length} pair(s) where prod wins with a defect on the new side -> ${opusPath}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv);

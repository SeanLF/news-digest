import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { CalibrationPair } from "./calibrate.ts";
import type { JudgeDefect, Outcome, Side } from "./model.ts";
import { loadCalibrationPairs, loadPairsFrom } from "./paths.ts";
import { collectJudgements, majorityOutcome, rowsOf } from "./score.ts";

export interface CalibrationModeStats {
  mode: string;
  identicalTotal: number;
  identical: number;
  identicalEqual: number;
  identicalRate: number | null;
  plantedTotal: number;
  planted: number;
  plantedCleanWins: number;
  plantedRate: number | null;
  defectNamed: number;
  unparseable: number;
  missing: number;
  trusted: boolean;
}

const cleanSideFor = (pair: CalibrationPair): Side => (pair.expect === "clean:B" ? "B" : "A");

export function collectCalibrationJudgements(rows: Record<string, unknown>[], pairs: CalibrationPair[]) {
  const adjusted = pairs.map((p) => ({ ...p, newIs: cleanSideFor(p) }));
  return collectJudgements(rows, new Map(adjusted.map((p) => [p.id, p])));
}

function defectNamedOnPlantedSide(pair: CalibrationPair, defects: JudgeDefect[]): boolean {
  if (pair.expect === "equal" || pair.plantKind === null) return false;
  const plantedSide: Side = cleanSideFor(pair) === "A" ? "B" : "A";
  return defects.some((d) => d.side === plantedSide && d.kind === pair.plantKind);
}

export function trustedFor(stats: CalibrationModeStats): boolean {
  return (
    stats.planted > 0 &&
    stats.plantedCleanWins * 10 >= stats.planted * 9 &&
    stats.identical > 0 &&
    stats.identicalEqual * 5 >= stats.identical * 4
  );
}

export function summariseCalibration(
  pairs: CalibrationPair[],
  outcomesById: ReadonlyMap<string, Outcome[]>,
  defectsById: ReadonlyMap<string, JudgeDefect[]>,
  unparseableById: ReadonlyMap<string, number>,
): CalibrationModeStats[] {
  const byMode = new Map<string, CalibrationModeStats>();
  const ensure = (mode: string): CalibrationModeStats => {
    let s = byMode.get(mode);
    if (!s) {
      s = {
        mode,
        identicalTotal: 0,
        identical: 0,
        identicalEqual: 0,
        identicalRate: null,
        plantedTotal: 0,
        planted: 0,
        plantedCleanWins: 0,
        plantedRate: null,
        defectNamed: 0,
        unparseable: 0,
        missing: 0,
        trusted: false,
      };
      byMode.set(mode, s);
    }
    return s;
  };
  for (const pair of pairs) {
    const s = ensure(pair.mode);
    s.unparseable += unparseableById.get(pair.id) ?? 0;
    const isIdentical = pair.expect === "equal";
    if (isIdentical) s.identicalTotal++;
    else s.plantedTotal++;
    const outcomes = outcomesById.get(pair.id);
    const majority = outcomes && outcomes.length ? majorityOutcome(outcomes) : undefined;
    if (majority === undefined) {
      s.missing++;
      continue;
    }
    if (isIdentical) {
      s.identical++;
      if (majority === "equal") s.identicalEqual++;
    } else {
      s.planted++;
      if (majority === "new") s.plantedCleanWins++;
      if (defectNamedOnPlantedSide(pair, defectsById.get(pair.id) ?? [])) s.defectNamed++;
    }
  }
  for (const s of byMode.values()) {
    s.identicalRate = s.identical ? s.identicalEqual / s.identical : null;
    s.plantedRate = s.planted ? s.plantedCleanWins / s.planted : null;
    s.trusted = trustedFor(s);
  }
  return [...byMode.values()].sort((x, y) => x.mode.localeCompare(y.mode));
}

function validateCalibrationPairs(pairs: CalibrationPair[]): CalibrationPair[] {
  for (const p of pairs) {
    if (p.expect !== "equal" && p.expect !== "clean:A" && p.expect !== "clean:B") {
      throw new Error(`pair ${p.id} has no calibration expect; point --pairs at calibration-pairs.json`);
    }
  }
  return pairs;
}

const pct = (rate: number | null): string => (rate === null ? "-" : `${(rate * 100).toFixed(1)}%`);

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
  if (!files.length) throw new Error("usage: node calibration-score.ts <promptfoo-output.json> [...] [--pairs <calibration-pairs.json>] [--data-dir <dir>]");
  const dir = dirname(fileURLToPath(import.meta.url));
  const pairs = validateCalibrationPairs(
    (pairsPathArg
      ? loadPairsFrom(resolve(pairsPathArg))
      : dataDirArg
        ? loadPairsFrom(join(resolve(dataDirArg), "calibration-pairs.json"))
        : loadCalibrationPairs(dir)) as CalibrationPair[],
  );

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
    const collected = collectCalibrationJudgements(rows, pairs);
    parseable += collected.parseable;
    unparseable += collected.unparseable;
    skippedNoVars += collected.skippedNoVars;
    unknownIds += collected.unknownIds;
    for (const [id, list] of collected.outcomesById) outcomesById.set(id, [...(outcomesById.get(id) ?? []), ...list]);
    for (const [id, list] of collected.defectsById) defectsById.set(id, [...(defectsById.get(id) ?? []), ...list]);
    for (const [id, n] of collected.unparseableById) unparseableById.set(id, (unparseableById.get(id) ?? 0) + n);
  }

  const stats = summariseCalibration(pairs, outcomesById, defectsById, unparseableById);
  console.log(`rows: ${totalRows} (parseable ${parseable}, unparseable ${unparseable}${skippedNoVars ? `, skipped-no-id ${skippedNoVars}` : ""}${unknownIds ? `, unknown-pair ${unknownIds}` : ""})`);
  console.log("mode        identical equal/total  planted clean/total  defect-named  unparseable  missing  verdict");
  for (const s of stats) {
    console.log(
      `${s.mode.padEnd(10)}  ${`${s.identicalEqual}/${s.identical} (${pct(s.identicalRate)})`.padStart(18)}  ${`${s.plantedCleanWins}/${s.planted} (${pct(s.plantedRate)})`.padStart(18)}  ${String(s.defectNamed).padStart(12)}  ${String(s.unparseable).padStart(11)}  ${String(s.missing).padStart(7)}  ${s.trusted ? "TRUSTED" : "NOT TRUSTED"}`,
    );
  }
  const missingTotal = stats.reduce((n, s) => n + s.missing, 0);
  if (missingTotal) console.log(`pairs with no parseable judgement: ${missingTotal} (excluded from denominators)`);
  const allTrusted = stats.length > 0 && stats.every((s) => s.trusted);
  console.log(`overall: ${allTrusted ? "TRUSTED" : "NOT TRUSTED"} (${stats.filter((s) => s.trusted).length}/${stats.length} modes trusted; planted clean >= 90% and identical equal >= 80% per mode)`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv);

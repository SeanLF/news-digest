import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Pair, Side } from "./model.ts";
import { newIsForId, renderOutput } from "./pairs.ts";
import { calibrationPairsPath, pairsPath } from "./paths.ts";

export type PlantKind = "unsupported_claim" | "lost_fact" | "broken_structure";
export type CalibrationExpect = "equal" | "clean:A" | "clean:B";

export interface CalibrationPair extends Pair {
  expect: CalibrationExpect;
  plantKind: PlantKind | null;
}

export interface PlantOptions {
  seed?: string;
  avoid?: string;
  context?: unknown;
}

export interface CalibrationBuild {
  pairs: CalibrationPair[];
  skippedPlants: number;
  skippedIdentical: number;
}

type Rec = Record<string, unknown>;

const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const asRec = (v: unknown): Rec => (isRec(v) ? v : {});
const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const asStr = (v: unknown): string => (typeof v === "string" ? v : "");
const strList = (v: unknown): string[] => asArray(v).map((x) => asStr(x)).filter(Boolean);
const ABSENT = "(story absent)";
const TEXT_MODES = new Set(["repair", "write", "coherence", "attribute", "threads"]);

const normalizeMode = (mode: string): string => {
  const m = mode.trim().toLowerCase();
  return m === "thread" ? "threads" : m;
};

function hashWord(seed: string): number {
  return createHash("sha256").update(seed).digest().readUInt32BE(0);
}

const ABBREVIATIONS = new Set([
  "mr", "mrs", "ms", "dr", "st", "vs", "ave", "blvd", "dept", "gov", "sen", "rep", "gen", "col", "sgt", "capt", "lt",
]);

export function splitSentences(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const sentences: string[] = [];
  let start = 0;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]!;
    if (ch !== "." && ch !== "!" && ch !== "?") continue;
    let j = i + 1;
    while (j < trimmed.length && "\"')\u201d\u2019".includes(trimmed[j]!)) j++;
    if (j >= trimmed.length) break;
    if (!/\s/.test(trimmed[j]!)) continue;
    let k = j;
    while (k < trimmed.length && /\s/.test(trimmed[k]!)) k++;
    if (k >= trimmed.length) break;
    if (!/[A-Z0-9"\u201c(\[]/.test(trimmed[k]!)) continue;
    const before = trimmed.slice(start, i + 1).trim();
    if (/(?:\s|^)(?:[A-Z]\.)+$/.test(before)) continue;
    const lastWord = before.replace(/[.!?]+$/, "").split(/\s+/).pop()?.toLowerCase() ?? "";
    if (ABBREVIATIONS.has(lastWord.replace(/\.$/, ""))) continue;
    sentences.push(trimmed.slice(start, j).trim());
    start = k;
    i = k - 1;
  }
  if (start < trimmed.length) sentences.push(trimmed.slice(start).trim());
  return sentences.filter(Boolean);
}

function scoreSentence(sentence: string): number {
  const digits = (sentence.match(/\d/g) ?? []).length;
  const tokens = sentence.match(/[A-Za-z][A-Za-z'-]*/g) ?? [];
  const proper = tokens.filter((t, i) => i > 0 && (/^[A-Z][a-z]/.test(t) || /^[A-Z]{2,}$/.test(t))).length;
  return digits * 2 + proper;
}

function unsupportedSentence(seed: string, avoid: string): string {
  for (let attempt = 0; ; attempt++) {
    const h = hashWord(`${seed} unsupported ${attempt}`);
    const n = 1000 + (h % 90000);
    const formatted = n.toLocaleString("en-US");
    if (avoid.includes(formatted) || avoid.includes(String(n))) continue;
    const templates = [
      `Officials said ${formatted} people were affected.`,
      `A further ${formatted} cases were recorded.`,
      `The total was put at ${formatted}.`,
    ];
    return templates[h % templates.length]!;
  }
}

export function plantText(text: string, kind: PlantKind, opts: PlantOptions = {}): string | undefined {
  const base = text.trim();
  if (!base) return undefined;
  if (kind === "unsupported_claim") {
    return `${text.trimEnd()} ${unsupportedSentence(opts.seed ?? "", opts.avoid ?? "")}`;
  }
  if (kind !== "lost_fact") return undefined;
  const sentences = splitSentences(base);
  if (sentences.length < 2) return undefined;
  let best = 0;
  for (let i = 1; i < sentences.length; i++) {
    if (scoreSentence(sentences[i]!) > scoreSentence(sentences[best]!)) best = i;
  }
  return sentences.filter((_, i) => i !== best).join(" ");
}

interface TextTarget {
  value: string;
  set: (v: string) => void;
}

function firstTextTarget(candidates: { value: unknown; set: (v: string) => void }[]): TextTarget | undefined {
  for (const c of candidates) {
    if (typeof c.value === "string" && c.value.trim()) return { value: c.value, set: c.set };
  }
  return undefined;
}

function repairTarget(root: unknown): TextTarget | undefined {
  const results = isRec(root) && Array.isArray(root["results"]) ? root["results"] : Array.isArray(root) ? root : [];
  const patches = results.filter(isRec).map((r) => (isRec(r["patched_fields"]) ? (r["patched_fields"] as Rec) : r));
  for (const field of ["summary", "headline", "why_it_matters"]) {
    const target = firstTextTarget(patches.map((p) => ({ value: p[field], set: (v: string) => { p[field] = v; } })));
    if (target) return target;
  }
  return undefined;
}

function writeStoryOf(entry: Rec): Rec {
  const draft = asRec(entry["draft"]);
  if (isRec(draft["story"])) return draft["story"];
  if (isRec(entry["story"])) return entry["story"];
  return entry;
}

function writeTarget(root: unknown): TextTarget | undefined {
  const rec = asRec(root);
  const stories: Rec[] = Array.isArray(root)
    ? root.filter(isRec).map(writeStoryOf)
    : Array.isArray(rec["stories"])
      ? rec["stories"].filter(isRec).map(writeStoryOf)
      : [...asArray(rec["must_know"]), ...asArray(rec["should_know"])].filter(isRec);
  for (const field of ["summary", "headline", "why_it_matters"]) {
    const target = firstTextTarget(stories.map((s) => ({ value: s[field], set: (v: string) => { s[field] = v; } })));
    if (target) return target;
  }
  return undefined;
}

function coherenceTarget(root: unknown): TextTarget | undefined {
  const results = isRec(root) && Array.isArray(root["results"]) ? root["results"] : Array.isArray(root) ? root : [];
  for (const r of results.filter(isRec)) {
    const target = firstTextTarget(
      asArray(r["claims"]).filter(isRec).map((c) => ({ value: c["text"], set: (v: string) => { c["text"] = v; } })),
    );
    if (target) return target;
  }
  return undefined;
}

function attributeTarget(root: unknown): TextTarget | undefined {
  const rec = asRec(root);
  const storiesRaw = rec["stories"];
  const stories: Rec[] = isRec(storiesRaw)
    ? Object.values(storiesRaw).filter(isRec)
    : asArray(storiesRaw).filter(isRec);
  for (const story of stories) {
    const target = firstTextTarget(
      asArray(story["claims"]).filter(isRec).map((c) => ({ value: c["text"], set: (v: string) => { c["text"] = v; } })),
    );
    if (target) return target;
  }
  return undefined;
}

function factTextOf(entry: unknown): string {
  if (typeof entry === "string") return entry;
  if (isRec(entry)) return asStr(entry["fact"] ?? entry["text"]);
  return "";
}

function threadsInstallmentRecs(root: unknown): Rec[] {
  if (Array.isArray(root)) return root.filter(isRec);
  const rec = asRec(root);
  const out: Rec[] = [];
  if (Array.isArray(rec["whats_new"])) out.push(rec);
  const raw = rec["installments"] ?? rec["thread_installments"];
  if (Array.isArray(raw)) out.push(...raw.filter(isRec));
  else if (isRec(raw)) out.push(...Object.values(raw).filter(isRec));
  return out;
}

function threadsFactsList(root: unknown): unknown[] | undefined {
  for (const inst of threadsInstallmentRecs(root)) {
    const list = inst["whats_new"];
    if (Array.isArray(list) && list.length) return list;
  }
  return undefined;
}

function factEntryLike(first: unknown, sentence: string): unknown {
  if (typeof first === "string") return sentence;
  if (isRec(first)) {
    const out: Rec = {};
    let seen = false;
    for (const [k, v] of Object.entries(first)) {
      if (k === "fact" || k === "text") {
        out[k] = sentence;
        seen = true;
      } else if (k === "sources" || k === "article_ids" || k === "cited_ids" || k === "source") out[k] = [];
      else out[k] = structuredClone(v);
    }
    if (!seen) out["fact"] = sentence;
    return out;
  }
  return { fact: sentence, sources: [] };
}

function plantThreadsStructured(cloned: unknown, kind: PlantKind, opts: PlantOptions): unknown {
  const list = threadsFactsList(cloned);
  if (!list) return undefined;
  if (kind === "unsupported_claim") {
    list.push(factEntryLike(list[0], unsupportedSentence(opts.seed ?? "", opts.avoid ?? "")));
    return cloned;
  }
  let best = -1;
  let bestScore = -1;
  list.forEach((entry, i) => {
    const score = scoreSentence(factTextOf(entry));
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  });
  if (best < 0) return undefined;
  list.splice(best, 1);
  return cloned;
}

function textTargetFor(mode: string, root: unknown): TextTarget | undefined {
  switch (mode) {
    case "repair":
      return repairTarget(root);
    case "write":
      return writeTarget(root);
    case "coherence":
      return coherenceTarget(root);
    case "attribute":
      return attributeTarget(root);
    default:
      return undefined;
  }
}

const pickIds = (rec: Rec): string[] => strList(rec["article_ids"] ?? rec["articleIds"] ?? rec["sources"]);

function dropLargestMustKnow(root: Rec): boolean {
  const must = asArray(root["must_know"]).filter(isRec) as Rec[];
  if (!must.length) return false;
  let best = 0;
  for (let i = 1; i < must.length; i++) {
    if (pickIds(must[i]!).length > pickIds(must[best]!).length) best = i;
  }
  (root["must_know"] as unknown[]).splice(best, 1);
  return true;
}

function mergeTwoLargestClusters(root: unknown): boolean {
  const list = isRec(root) && Array.isArray(root["clusters"])
    ? (root["clusters"] as unknown[])
    : Array.isArray(root)
      ? root
      : undefined;
  if (!list || list.length < 2) return false;
  const sizes = list.map((c) => strList(asRec(c)["article_ids"]).length);
  const ranked = list.map((_, i) => i).sort((x, y) => sizes[y]! - sizes[x]! || x - y);
  const [a, b] = [ranked[0]!, ranked[1]!];
  const larger = sizes[a]! > sizes[b]! ? a : sizes[b]! > sizes[a]! ? b : Math.min(a, b);
  const earlier = Math.min(a, b);
  const later = Math.max(a, b);
  const base = asRec(list[larger]);
  const ids = [...new Set([...strList(asRec(list[earlier])["article_ids"]), ...strList(asRec(list[later])["article_ids"])])];
  base["article_ids"] = ids;
  list.splice(later, 1);
  list[earlier] = base;
  return true;
}

export function plantStructured(mode: string, output: unknown, kind: PlantKind, opts: PlantOptions = {}): unknown {
  const m = normalizeMode(mode);
  const cloned = structuredClone(output) as unknown;
  if (m === "select") {
    if (kind !== "lost_fact" || !isRec(cloned) || !dropLargestMustKnow(cloned)) return undefined;
    return cloned;
  }
  if (m === "cluster") {
    if (kind !== "broken_structure" || !mergeTwoLargestClusters(cloned)) return undefined;
    return cloned;
  }
  if (!TEXT_MODES.has(m) || kind === "broken_structure") return undefined;
  if (m === "threads") return plantThreadsStructured(cloned, kind, opts);
  const target = textTargetFor(m, cloned);
  if (!target) return undefined;
  const planted = plantText(target.value, kind, opts);
  if (planted === undefined) return undefined;
  target.set(planted);
  return cloned;
}

export function renderPlanted(
  mode: string,
  output: unknown,
  kind: PlantKind,
  opts: PlantOptions = {},
): string | undefined {
  const planted = plantStructured(mode, output, kind, opts);
  if (planted === undefined) return undefined;
  return renderOutput(mode, planted, opts.context);
}

function plantInFieldLines(
  lines: string[],
  re: RegExp,
  fieldPriority: string[],
  kind: PlantKind,
  opts: PlantOptions,
): string | undefined {
  for (const field of fieldPriority) {
    const idx = lines.findIndex((l) => {
      const match = l.match(re);
      return match !== null && match[2] === field;
    });
    if (idx < 0) continue;
    const match = lines[idx]!.match(re)!;
    const planted = plantText(match[4]!, kind, opts);
    if (planted === undefined) return undefined;
    const out = [...lines];
    out[idx] = `${match[1]}${match[2]}${match[3]}${planted}`;
    return out.join("\n");
  }
  return undefined;
}

function plantInClaimLines(
  lines: string[],
  re: RegExp,
  kind: PlantKind,
  opts: PlantOptions,
): string | undefined {
  const idx = lines.findIndex((l) => re.test(l));
  if (idx < 0) return undefined;
  const match = lines[idx]!.match(re)!;
  const planted = plantText(match[2]!, kind, opts);
  if (planted === undefined) return undefined;
  const out = [...lines];
  out[idx] = `${match[1]}${planted}${match[3]}`;
  return out.join("\n");
}

function plantSelectRendered(lines: string[], kind: PlantKind): string | undefined {
  if (kind !== "lost_fact") return undefined;
  const headerIdx = lines.findIndex((l) => /^must_know \(\d+\):$/.test(l));
  if (headerIdx < 0) return undefined;
  const header = lines[headerIdx]!.match(/^must_know \((\d+)\):$/)!;
  const pickIdxs: number[] = [];
  for (let i = headerIdx + 1; i < lines.length; i++) {
    if (/^(must_know|should_know) \(\d+\):$/.test(lines[i]!) || lines[i]!.startsWith("not_covered_blurb:")) break;
    if (lines[i]!.startsWith("- ")) pickIdxs.push(i);
  }
  if (!pickIdxs.length) return undefined;
  const countFor = (line: string): number => {
    const withCount = line.match(/\((\d+) articles?\)/);
    if (withCount) return Number(withCount[1]);
    const colon = line.indexOf(": ");
    if (colon < 0) return 0;
    const rest = line.slice(colon + 2).trim();
    if (!rest || rest === "(no article ids)") return 0;
    return rest.split(",").map((s) => s.trim()).filter(Boolean).length;
  };
  let best = pickIdxs[0]!;
  for (const i of pickIdxs.slice(1)) {
    if (countFor(lines[i]!) > countFor(lines[best]!)) best = i;
  }
  const out = lines.filter((_, i) => i !== best);
  const newHeaderIdx = out.findIndex((l) => /^must_know \(\d+\):$/.test(l));
  const n = Number(header[1]!);
  out[newHeaderIdx] = `must_know (${Math.max(0, n - 1)}):`;
  return out.join("\n");
}

interface ClusterLine {
  pos: number;
  story: string;
  size: number;
  ids: string;
}

function plantClusterRendered(lines: string[], kind: PlantKind): string | undefined {
  if (kind !== "broken_structure") return undefined;
  const re = /^cluster \d+: (.*) — (\d+) articles?(?:: (.*))?$/;
  const entries: ClusterLine[] = [];
  lines.forEach((line, pos) => {
    const match = line.match(re);
    if (match) entries.push({ pos, story: match[1]!, size: Number(match[2]!), ids: match[3] ?? "" });
  });
  if (entries.length < 2) return undefined;
  const ranked = [...entries].sort((x, y) => y.size - x.size || x.pos - y.pos);
  const [r1, r2] = [ranked[0]!, ranked[1]!];
  const larger = r1.size > r2.size ? r1 : r2.size > r1.size ? r2 : r1.pos < r2.pos ? r1 : r2;
  const earlier = r1.pos < r2.pos ? r1 : r2;
  const later = r1.pos < r2.pos ? r2 : r1;
  const idList = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);
  const mergedIds = [...new Set([...idList(earlier.ids), ...idList(later.ids)])].join(", ");
  const merged: ClusterLine = { pos: earlier.pos, story: larger.story, size: r1.size + r2.size, ids: mergedIds };
  const remaining = entries.filter((e) => e.pos !== later.pos).map((e) => (e.pos === earlier.pos ? merged : e));
  const rebuilt = new Map(remaining.map((e, i) => [e.pos, i]));
  const out: string[] = [];
  lines.forEach((line, pos) => {
    if (pos === later.pos) return;
    const idx = rebuilt.get(pos);
    if (idx === undefined) {
      out.push(line);
      return;
    }
    const e = remaining[idx]!;
    out.push(`cluster ${idx}: ${e.story} — ${e.size} article${e.size === 1 ? "" : "s"}${e.ids ? `: ${e.ids}` : ""}`);
  });
  return out.join("\n");
}

function plantThreadsRendered(lines: string[], kind: PlantKind, opts: PlantOptions): string | undefined {
  const re = /^(\s*- whats_new: )(.*)$/;
  interface FactLine { pos: number; prefix: string; core: string; suffix: string }
  const parse = (pos: number): FactLine | undefined => {
    const match = lines[pos]!.match(re);
    if (!match) return undefined;
    const rest = match[2]!;
    const at = rest.lastIndexOf(" (sources:");
    const suffix = at >= 0 && rest.endsWith(")") ? rest.slice(at) : "";
    return { pos, prefix: match[1]!, core: suffix ? rest.slice(0, at) : rest, suffix };
  };
  const firstPos = lines.findIndex((l) => re.test(l));
  if (firstPos < 0) return undefined;
  const block: FactLine[] = [];
  for (let pos = firstPos; pos < lines.length; pos++) {
    const entry = parse(pos);
    if (!entry) break;
    block.push(entry);
  }
  if (!block.length) return undefined;
  if (kind === "unsupported_claim") {
    const sentence = unsupportedSentence(opts.seed ?? "", opts.avoid ?? "");
    const first = block[0]!;
    const line = first.suffix ? `${first.prefix}${sentence} (sources: (none))` : `${first.prefix}${sentence}`;
    const out = [...lines];
    out.splice(block[block.length - 1]!.pos + 1, 0, line);
    return out.join("\n");
  }
  let best = block[0]!;
  for (const entry of block.slice(1)) {
    if (scoreSentence(entry.core) > scoreSentence(best.core)) best = entry;
  }
  return lines.filter((_, i) => i !== best.pos).join("\n");
}

export function plantRendered(mode: string, text: string, kind: PlantKind, opts: PlantOptions = {}): string | undefined {
  const m = normalizeMode(mode);
  const lines = text.split("\n");
  if (m === "select") return plantSelectRendered(lines, kind);
  if (m === "cluster") return plantClusterRendered(lines, kind);
  if (!TEXT_MODES.has(m) || kind === "broken_structure") return undefined;
  if (m === "repair") {
    return plantInFieldLines(lines, /^(\s*)(summary|headline|why_it_matters)( after: )(.*)$/, ["summary", "headline", "why_it_matters"], kind, opts);
  }
  if (m === "write") {
    return plantInFieldLines(lines, /^(\s*)(summary|headline|why_it_matters)(: )(.*)$/, ["summary", "headline", "why_it_matters"], kind, opts);
  }
  if (m === "coherence") {
    return plantInClaimLines(lines, /^(\s*(?:kept|dropped): \[[^\]]+\] )(.*)( — supported_by: .*)$/, kind, opts);
  }
  if (m === "attribute") {
    return plantInClaimLines(lines, /^(- \[[^\]]+\] )(.*)( — supported_by: .*)$/, kind, opts);
  }
  if (m === "threads") return plantThreadsRendered(lines, kind, opts);
  return undefined;
}

const ABSENT_TEXTS = new Set([ABSENT, "(thread absent)"]);
const sideText = (pair: Pair): string | undefined =>
  [pair.a, pair.b].find((s) => typeof s === "string" && s.trim() !== "" && !ABSENT_TEXTS.has(s.trim()));

function plantKindFor(mode: string, plantedSoFar: number): PlantKind {
  const m = normalizeMode(mode);
  if (m === "select") return "lost_fact";
  if (m === "cluster") return "broken_structure";
  return plantedSoFar % 2 === 0 ? "unsupported_claim" : "lost_fact";
}

function seededCleanSide(id: string): Side {
  const digest = createHash("sha256").update(`${id}:clean`).digest();
  return (digest[0] ?? 0) % 2 === 0 ? "A" : "B";
}

export function buildCalibrationPairs(realPairs: Pair[], opts: { perMode?: number } = {}): CalibrationBuild {
  const perMode = opts.perMode ?? 20;
  const modes: string[] = [];
  for (const p of realPairs) if (!modes.includes(p.mode)) modes.push(p.mode);
  const pairs: CalibrationPair[] = [];
  let skippedPlants = 0;
  let skippedIdentical = 0;
  for (const mode of modes) {
    const modePairs = realPairs.filter((p) => p.mode === mode);
    let identical = 0;
    for (const p of modePairs) {
      if (identical >= perMode) break;
      const side = sideText(p);
      if (side === undefined) {
        skippedIdentical++;
        continue;
      }
      const id = `cal-ident-${mode}-${identical}-${p.id}`;
      pairs.push({
        id,
        mode: p.mode,
        run: p.run,
        a: side,
        b: side,
        newIs: newIsForId(id),
        context: p.context,
        expect: "equal",
        plantKind: null,
      });
      identical++;
    }
    let planted = 0;
    for (const p of modePairs) {
      if (planted >= perMode) break;
      const side = sideText(p);
      if (side === undefined) {
        skippedPlants++;
        continue;
      }
      const kind = plantKindFor(mode, planted);
      const id = `cal-plant-${mode}-${planted}-${p.id}`;
      const dirty = plantRendered(mode, side, kind, { seed: id, avoid: `${p.context}\n${side}` });
      if (dirty === undefined) {
        skippedPlants++;
        continue;
      }
      const cleanIs = seededCleanSide(id);
      pairs.push({
        id,
        mode: p.mode,
        run: p.run,
        a: cleanIs === "A" ? side : dirty,
        b: cleanIs === "A" ? dirty : side,
        newIs: newIsForId(id),
        context: p.context,
        expect: `clean:${cleanIs}`,
        plantKind: kind,
      });
      planted++;
    }
  }
  return { pairs, skippedPlants, skippedIdentical };
}

function main(argv: string[]): void {
  const args = argv.slice(2);
  let outPath: string | undefined;
  let inPath: string | undefined;
  let perMode = 20;
  const files: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--out" && args[i + 1]) outPath = args[++i];
    else if (a.startsWith("--out=")) outPath = a.slice("--out=".length);
    else if (a === "--in" && args[i + 1]) inPath = args[++i];
    else if (a.startsWith("--in=")) inPath = a.slice("--in=".length);
    else if (a === "--per-mode" && args[i + 1]) perMode = Number(args[++i]);
    else if (a.startsWith("--per-mode=")) perMode = Number(a.slice("--per-mode=".length));
    else if (!a.startsWith("-")) files.push(a);
  }
  if (!Number.isInteger(perMode) || perMode < 1) throw new Error(`--per-mode must be a positive integer, got ${perMode}`);
  const dir = dirname(fileURLToPath(import.meta.url));
  const input = inPath ? resolve(inPath) : files[0] ? resolve(files[0]) : pairsPath(dir);
  const dest = outPath ? resolve(outPath) : calibrationPairsPath(dir);
  const realPairs = JSON.parse(readFileSync(input, "utf8")) as Pair[];
  const { pairs, skippedPlants, skippedIdentical } = buildCalibrationPairs(realPairs, { perMode });
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, `${JSON.stringify(pairs, null, 2)}\n`);
  const identicalCount = pairs.filter((p) => p.expect === "equal").length;
  console.log(
    `wrote ${pairs.length} calibration pairs to ${dest} (identical ${identicalCount}, planted ${pairs.length - identicalCount}, skipped plants ${skippedPlants}, skipped identical ${skippedIdentical})`,
  );
  const modes: string[] = [];
  for (const p of realPairs) if (!modes.includes(p.mode)) modes.push(p.mode);
  for (const mode of modes) {
    const identical = pairs.filter((p) => p.mode === mode && p.expect === "equal").length;
    const planted = pairs.filter((p) => p.mode === mode && p.expect !== "equal");
    const byKind = new Map<string, number>();
    for (const p of planted) byKind.set(p.plantKind ?? "?", (byKind.get(p.plantKind ?? "?") ?? 0) + 1);
    const kinds = [...byKind.keys()].sort().map((k) => `${k} ${byKind.get(k)}`).join(", ");
    console.log(`${mode}: identical ${identical}, planted ${planted.length}${kinds ? ` (${kinds})` : ""}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv);

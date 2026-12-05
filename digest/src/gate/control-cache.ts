import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { parse } from "yaml";
import { controlResult } from "./control.ts";
import type { Plant } from "./plant.ts";
import type { JudgeVerdict } from "./verdict.ts";

export const JUDGE_PACKAGES: Readonly<Record<string, readonly string[]>> = {
  "anthropic:claude-agent-sdk": ["promptfoo", "@anthropic-ai/claude-agent-sdk"],
  "openai:codex-sdk": ["promptfoo", "@openai/codex-sdk", "codex"],
};

export const JUDGE_CODE: readonly string[] = [
  "../dist/contracts/ids.js",
  "../dist/gate/control.js",
  "../dist/gate/verdict.js",
];

const read = (f: string): string => readFileSync(f, "utf8");

export function judgeFiles(input: { configPath: string; fixtures: string; fixture: string }): Record<string, string> {
  const { configPath, fixtures, fixture } = input;
  const configText = read(configPath);
  const gate = dirname(configPath);
  const prompts = ((parse(configText) as { prompts?: unknown[] }).prompts ?? [])
    .filter((p): p is string => typeof p === "string" && p.startsWith("file://"))
    .map((p) => p.slice("file://".length));
  const planted = join(fixtures, fixture, "planted");
  const fixtureFiles = readdirSync(planted, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => join(d.parentPath, d.name));
  return {
    "gate/judges.yaml": configText,
    "gate/rubric.md": read(join(gate, "rubric.md")),
    ...Object.fromEntries([...prompts, ...JUDGE_CODE].map((p) => [p, read(join(gate, p))])),
    ...Object.fromEntries(fixtureFiles.map((f) => [`${fixture}/planted/${relative(planted, f)}`, read(f)])),
  };
}

export interface JudgeProvider {
  id: string;
  label: string;
}

export function judgeProviders(configText: string): JudgeProvider[] {
  const doc = parse(configText) as { providers?: { id?: unknown; label?: unknown }[] } | null;
  return (doc?.providers ?? []).map((p, i) => {
    if (typeof p.id !== "string" || typeof p.label !== "string")
      throw new Error(`judge provider ${i} needs a string id and label`);
    return { id: p.id, label: p.label };
  });
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export function judgeKey(input: {
  provider: JudgeProvider;
  files: Record<string, string>;
  versions: Record<string, string>;
  fixture: string;
}): string {
  const { provider, files, versions, fixture } = input;
  const packages = JUDGE_PACKAGES[provider.id];
  if (!packages) throw new Error(`no version list for judge provider ${provider.id}: add it to JUDGE_PACKAGES`);
  const pinned = packages.map((p) => {
    const v = versions[p];
    if (!v) throw new Error(`judge ${provider.label} needs the version of ${p}`);
    return [p, v];
  });
  const hashed = Object.keys(files)
    .toSorted()
    .map((name) => [name, sha256(files[name]!)]);
  return sha256(JSON.stringify({ provider, fixture, versions: pinned, files: hashed })).slice(0, 16);
}

export type ControlResult = ReturnType<typeof controlResult>;

export interface ControlLine extends ControlResult {
  date: string;
  sha: string;
  judge: string;
  key: string;
  fixture: string;
  reps: number;
  results?: string;
}

export interface ControlEntry extends ControlResult {
  key: string;
  fixture: string;
  reps: number;
  source: string;
}

export function parseControlLines(text: string): ControlLine[] {
  return text
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as ControlLine);
}

export function cachedControl(lines: ControlLine[], judge: string, key: string, reps: number): ControlLine | undefined {
  const latest = lines.findLast((l) => l.judge === judge && l.key === key);
  return latest?.pass && latest.reps >= reps ? latest : undefined;
}

export interface ControlPlan {
  fixture: string;
  reps: number;
  keys: Record<string, string>;
  cached: Record<string, ControlLine>;
  need: string[];
}

export function planControls(input: {
  judges: string[];
  keys: Record<string, string>;
  lines: ControlLine[];
  reps: number;
  force: boolean;
  fixture: string;
}): ControlPlan {
  const { judges, keys, lines, reps, force, fixture } = input;
  const cached: Record<string, ControlLine> = {};
  const need: string[] = [];
  for (const judge of judges) {
    const key = keys[judge];
    if (!key) throw new Error(`no judge key for ${judge}`);
    const hit = force ? undefined : cachedControl(lines, judge, key, reps);
    if (hit) cached[judge] = hit;
    else need.push(judge);
  }
  return { fixture, reps, keys, cached, need };
}

const reEscape = (s: string) => s.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function providerFilter(labels: string[]): string {
  return `^(${labels.map(reEscape).join("|")})$`;
}

export function settleControls(
  plan: ControlPlan,
  fresh: Map<string, (JudgeVerdict[] | null)[]>,
  plants: Plant[],
  meta: { date: string; sha: string; results?: string },
): { control: Record<string, ControlEntry>; lines: ControlLine[] } {
  const control: Record<string, ControlEntry> = {};
  const lines: ControlLine[] = [];
  for (const [judge, hit] of Object.entries(plan.cached)) {
    const { caught, total, recall, pass, key, fixture, reps } = hit;
    control[judge] = { caught, total, recall, pass, key, fixture, reps, source: `${hit.date} ${hit.sha}` };
  }
  for (const judge of plan.need) {
    const runs = fresh.get(judge) ?? [];
    const readable = runs.filter((r) => r !== null).length;
    const scored = controlResult(plants, runs);
    const result = { ...scored, pass: scored.pass && readable >= plan.reps };
    const base = { key: plan.keys[judge]!, fixture: plan.fixture, reps: readable };
    control[judge] = { ...result, ...base, source: "this run" };
    lines.push({ ...meta, judge, ...base, ...result });
  }
  return { control, lines };
}

import type { JudgeDefect, JudgeVerdict, Side } from "./model.ts";

const KINDS = new Set(["unsupported_claim", "lost_fact", "wrong_story", "broken_structure", "other"]);

export function parseJudgeOutput(output: unknown): JudgeVerdict | undefined {
  if (typeof output !== "string") return undefined;
  const start = output.indexOf("{");
  const end = output.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(output.slice(start, end + 1));
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
  const rec = parsed as Record<string, unknown>;
  const rawVerdict = rec["verdict"];
  if (typeof rawVerdict !== "string") return undefined;
  const v = rawVerdict.trim();
  const verdict: JudgeVerdict["verdict"] | undefined =
    v === "A" || v === "B" ? v : v.toLowerCase() === "equal" ? "equal" : undefined;
  if (!verdict) return undefined;
  const rawDefects = rec["defects"];
  if (rawDefects !== undefined && !Array.isArray(rawDefects)) return undefined;
  const defects: JudgeDefect[] = [];
  for (const entry of rawDefects ?? []) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const e = entry as Record<string, unknown>;
    const side = e["side"];
    if (side !== "A" && side !== "B") continue;
    const kindRaw = typeof e["kind"] === "string" ? e["kind"] : "other";
    const kind = (KINDS.has(kindRaw) ? kindRaw : "other") as JudgeDefect["kind"];
    defects.push({ side: side as Side, kind, detail: typeof e["detail"] === "string" ? e["detail"] : "" });
  }
  return { verdict, defects };
}

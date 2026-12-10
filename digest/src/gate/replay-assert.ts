import { breaches, score, type Rule } from "./replay-score.ts";
import type { Mode } from "./stage-replay.ts";

interface Out {
  mode: Mode;
  artifact: unknown;
  failure?: { error: string; prodOnFailure: string };
  reference: unknown;
  skipped?: string;
  request?: unknown;
  stories?: { request: unknown }[];
}

export default function replayAssert(output: string, context: { vars: { rule?: Rule | string } }) {
  const o = JSON.parse(output) as Out;
  const rule: Rule =
    typeof context.vars.rule === "string" ? (JSON.parse(context.vars.rule) as Rule) : (context.vars.rule ?? {});
  if (o.skipped) {
    return { pass: true, score: 1, reason: `skipped: ${o.skipped}`, namedScores: { skipped: 1 } };
  }
  if (o.failure) {
    return {
      pass: false,
      score: 0,
      reason: `stage failed: ${o.failure.error} (in a run: ${o.failure.prodOnFailure})`,
      namedScores: { failed: 1 },
    };
  }
  const { scores, missed, extra } = score(
    o.mode,
    o.artifact,
    o.reference,
    o.request ?? o.stories?.map((s) => s.request),
  );
  const all = { failed: 0, ...scores };
  const b = breaches(all, rule);
  const listed = [
    missed?.length ? `missed: ${missed.join(" | ")}` : "",
    extra?.length ? `extra: ${extra.join(" | ")}` : "",
  ]
    .filter(Boolean)
    .join("; ");
  const repairPass = o.mode !== "repair" || ((scores["failed"] ?? all.failed) === 0 && scores["storiesCovered"] === 1);
  const pass = b.length === 0 && repairPass;
  return {
    pass,
    score:
      o.mode === "repair"
        ? (scores["failed"] ?? 0)
          ? 0
          : (scores["storiesCovered"] ?? 0) * (scores["kindMatch"] ?? 0)
        : b.length === 0
          ? 1
          : 0,
    reason: `${b.length ? `breaches ${b.join(", ")}` : "within the rule"}${listed ? `; ${listed}` : ""}`,
    namedScores: all,
  };
}

import { createHash } from "node:crypto";
import { renderBody, type StageSpec } from "./prompt.ts";

export function stageInputKey(
  spec: StageSpec,
  today: string,
  files: ReadonlyMap<string, string>,
  message: string,
): string {
  const canonical = JSON.stringify({
    name: spec.name,
    model: spec.model,
    thinking: spec.thinking,
    tools: spec.tools,
    effort: spec.effort ?? null,
    system: renderBody(spec.body, today),
    files: [...files].toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    message,
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

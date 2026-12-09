// Muse coherence experiment: extract the JSON object, then score with planted-assert unchanged.
import plantedAssert from "../../../digest/src/gate/planted-assert.ts";

export default function score(
  output: string,
  context: { vars: { draft: string; key: string; maxFalseDrops: number } },
) {
  const text = output.trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  const candidate = start >= 0 && end > start ? text.slice(start, end + 1) : output;
  return plantedAssert(candidate, context);
}

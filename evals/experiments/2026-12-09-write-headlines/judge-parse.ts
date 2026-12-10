export function parseSameStoryLines(output: unknown): number[] | undefined {
  if (typeof output !== "string") return undefined;
  const text = output.trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== "object") return undefined;
  const lines = (parsed as Record<string, unknown>)["same_story_lines"];
  if (!Array.isArray(lines)) return undefined;
  if (!lines.every((n) => Number.isInteger(n) && (n as number) >= 1)) return undefined;
  return lines as number[];
}

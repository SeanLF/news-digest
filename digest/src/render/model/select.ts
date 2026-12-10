import { assertNoUrls, scrubUrls } from "../../contracts/ids.ts";

export const SELECT_REQUIRED = ["clusters.json", "recap.txt", "sources.csv"];
export const SELECT_OPTIONAL = ["weekly_recap.txt", "yesterday_headlines.txt"];

export function clustersOnePerLine(text: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return text;
  }
  if (typeof parsed !== "object" || parsed === null || Object.keys(parsed).length !== 1) return text;
  const clusters = (parsed as { clusters?: unknown }).clusters;
  if (!Array.isArray(clusters)) return text;
  const lines = clusters.map((c: unknown, i) =>
    typeof c === "object" && c !== null && !Array.isArray(c)
      ? JSON.stringify({ cluster_id: `C${i + 1}`, ...c })
      : JSON.stringify(c),
  );
  return [`{"clusters":[`, ...lines.map((line, i) => (i < lines.length - 1 ? `${line},` : line)), "]}"].join("\n");
}

export function selectFiles(stored: ReadonlyMap<string, string>): [string, string][] {
  return [...stored].map(([name, text]) => {
    const scrubbed = scrubUrls(text);
    assertNoUrls(scrubbed);
    return [name, name === "clusters.json" ? clustersOnePerLine(scrubbed) : scrubbed];
  });
}

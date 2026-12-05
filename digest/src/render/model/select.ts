import { assertNoUrls, scrubUrls } from "../../contracts/ids.ts";

export const SELECT_REQUIRED = ["clusters.json", "recap.txt", "sources.csv"];
export const SELECT_OPTIONAL = ["weekly_recap.txt", "yesterday_headlines.txt"];
export const isArticleCsv = (name: string): boolean => /^articles_\d+\.csv$/.test(name);

export function selectFiles(stored: ReadonlyMap<string, string>): [string, string][] {
  return [...stored].map(([name, text]) => {
    const scrubbed = scrubUrls(text);
    assertNoUrls(scrubbed);
    return [name, scrubbed];
  });
}

export const selectMessage = (dir: string, note?: string): string =>
  `The input directory is ${dir}. Begin.${note ? `\n\nOperator note for this attempt: ${note}` : ""}`;

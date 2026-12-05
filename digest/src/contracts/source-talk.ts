const SOURCE = "(?:summary|excerpt|text|article|report|source|headline)s?";

const PATTERNS: readonly RegExp[] = [
  /\btruncated\b/i,
  new RegExp(`\\b${SOURCE} (?:is|was|are|were) (?:cut off|cut short|incomplete)\\b`, "i"),
  new RegExp(
    `\\b${SOURCE}\\b[^.]{0,25}\\b(?:gives?|offers?|provides?) no (?:further |more )?(?:detail|details|information)\\b`,
    "i",
  ),
  new RegExp(
    `\\b${SOURCE}\\b[^.]{0,25}\\b(?:does(?:n't| not)|did(?:n't| not)) (?:say|specify|detail|state|give|mention|explain)\\b`,
    "i",
  ),
];

export function talksAboutSource(text: string): boolean {
  return PATTERNS.some((p) => p.test(text));
}

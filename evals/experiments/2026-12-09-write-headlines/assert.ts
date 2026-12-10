import { parseSameStoryLines } from "./judge-parse.ts";

export default function assertJudgeOutput(output: string) {
  const lines = parseSameStoryLines(output);
  if (lines === undefined) return { pass: false, score: 0, reason: "unparseable: no same_story_lines array" };
  return { pass: true, score: 1, reason: `parsed ${lines.length} line(s)` };
}

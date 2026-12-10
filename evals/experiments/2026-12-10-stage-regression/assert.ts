import { parseJudgeOutput } from "./judge-parse.ts";

export default function assertJudgeOutput(output: string) {
  const parsed = parseJudgeOutput(output);
  if (!parsed) return { pass: false, score: 0, reason: "unparseable: no verdict/defects JSON" };
  return { pass: true, score: 1, reason: `verdict ${parsed.verdict}, ${parsed.defects.length} defect(s)` };
}

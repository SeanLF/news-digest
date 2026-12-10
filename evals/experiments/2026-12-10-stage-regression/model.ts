export interface Pair {
  id: string;
  mode: string;
  run: number;
  a: string;
  b: string;
  newIs: "A" | "B";
  context: string;
}

export type Side = "A" | "B";

export interface JudgeDefect {
  side: Side;
  kind: "unsupported_claim" | "lost_fact" | "wrong_story" | "broken_structure" | "other";
  detail: string;
}

export interface JudgeVerdict {
  verdict: Side | "equal";
  defects: JudgeDefect[];
}

export type Outcome = "new" | "prod" | "equal";

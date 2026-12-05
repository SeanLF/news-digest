export const RUN_OUTCOMES = ["sent", "disabled", "rejected", "held-out", "skipped", "unrecorded"] as const;
export type RunOutcome = (typeof RUN_OUTCOMES)[number];

export type RunState = { status: "running" } | { status: "failed" } | { status: "completed"; outcome: RunOutcome };

export const RUN_STATES: readonly RunState[] = [
  { status: "running" },
  { status: "failed" },
  ...RUN_OUTCOMES.map((outcome): RunState => ({ status: "completed", outcome })),
];

const outcomeOf = (s: RunState): RunOutcome | null => (s.status === "completed" ? s.outcome : null);

export function canTransition(from: RunState, to: RunState, published: boolean): boolean {
  if (from.status === to.status && outcomeOf(from) === outcomeOf(to)) return true;
  if (from.status === "running") return to.status === "completed" || to.status === "failed";
  if (from.status === "failed") return to.status === "running";
  return from.outcome !== "sent" && to.status === "running" && !published;
}

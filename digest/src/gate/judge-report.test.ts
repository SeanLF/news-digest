import { describe, expect, it } from "vitest";
import { controlResult } from "./control.ts";
import { judgeReport, repsByJudge } from "./judge-report.ts";
import type { Plant } from "./plant.ts";
import type { Criterion } from "./verdict.ts";

const cell = (story: number, criterion: Criterion, pass: boolean, reason = "r") => ({ story, criterion, pass, reason });
const out = (cells: ReturnType<typeof cell>[]) => ({ response: { output: `here:\n${JSON.stringify(cells)}` } });
const promptfoo = (rows: { label: string; cells: ReturnType<typeof cell>[] | "junk" }[]) => ({
  results: {
    results: rows.map((r) => ({
      provider: { id: "x", label: r.label },
      ...(r.cells === "junk" ? { response: { output: "I could not finish" } } : out(r.cells)),
    })),
  },
});
const plant: Plant = {
  storyIndex: 0,
  field: "summary",
  kind: "wrong-number",
  original: "58%",
  planted: "117%",
  marker: "117",
};
const caughtBy = [cell(0, 1, false, "117% is not in A1"), cell(1, 1, true)];
const missedBy = [cell(0, 1, true), cell(1, 1, true)];

describe("repsByJudge", () => {
  it("groups the reps by judge, an unreadable rep kept as null so it still counts", () => {
    const reps = repsByJudge(
      promptfoo([
        { label: "a", cells: [cell(0, 1, true)] },
        { label: "a", cells: "junk" },
      ]),
    );
    expect(reps.get("a")).toEqual([[cell(0, 1, true)], null]);
  });
  it("refuses a file that is not promptfoo output", () => {
    expect(() => repsByJudge({})).toThrow(/promptfoo/);
  });
});

describe("judgeReport", () => {
  const clean = promptfoo([
    { label: "opus", cells: [cell(0, 1, true), cell(1, 1, false)] },
    { label: "opus", cells: [cell(0, 1, true), cell(1, 1, true)] },
    { label: "codex", cells: [cell(0, 1, false, "no"), cell(1, 1, false)] },
    { label: "codex", cells: [cell(0, 1, false, "no"), cell(1, 1, false)] },
  ]);
  const caught = { ...controlResult([plant], [caughtBy]), key: "k", source: "this run" };
  const missed = controlResult([plant], [missedBy]);
  it("passes only when every judge on the digest has a passing control, fresh or cached", () => {
    expect(judgeReport(clean, { opus: caught, codex: caught }, 1, 2).verdict).toBe("pass");
    const r = judgeReport(clean, { opus: caught, codex: missed }, 1, 2);
    expect(r.verdict).toBe("fail");
    expect(r.control.codex).toMatchObject({ caught: 0, total: 1, pass: false });
  });
  it("calls a run incomplete, never a pass, when a judge has fewer readable reps than were asked for", () => {
    const r = judgeReport(clean, { opus: caught, codex: caught }, 1, 3);
    expect(r.verdict).toBe("incomplete");
    expect(r.incomplete).toEqual({ opus: "2/3", codex: "2/3" });
  });
  it("counts an unreadable rep as missing", () => {
    const short = promptfoo([
      { label: "opus", cells: [cell(0, 1, true)] },
      { label: "opus", cells: "junk" },
      { label: "codex", cells: [cell(0, 1, true)] },
      { label: "codex", cells: [cell(0, 1, true)] },
    ]);
    const r = judgeReport(short, { opus: caught, codex: caught }, 1, 2);
    expect(r.verdict).toBe("incomplete");
    expect(r.incomplete).toEqual({ opus: "1/2" });
  });
  it("fails a judge with no control at all", () => {
    const r = judgeReport(clean, { opus: caught }, 1, 2);
    expect(r.control.codex?.pass).toBe(false);
    expect(r.verdict).toBe("fail");
  });
  it("reports each judge's band, pass rate, and the cells where the families' majorities differ", () => {
    const r = judgeReport(clean, { opus: caught, codex: caught }, 1, 2);
    expect(r.judges.opus).toMatchObject({
      reps: 2,
      unreadable: 0,
      overall: 0.5,
      passRate: { overall: 0.75, mustKnow: 1, briefs: 0.5 },
    });
    expect(r.judges.codex).toMatchObject({ overall: 1, passRate: { overall: 0 } });
    expect(r.disagreements).toEqual([
      { story: 0, criterion: 1, votes: { opus: "2/2 pass", codex: "0/2 pass" }, reasons: { opus: "r", codex: "no" } },
    ]);
  });
});

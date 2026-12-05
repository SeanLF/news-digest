import { describe, expect, it } from "vitest";
import { openDb } from "../store/db.ts";
import { migratedDb } from "../store/test-db.ts";
import { canTransition, RUN_STATES, type RunState } from "./run-state.ts";

const outcomeOf = (s: RunState): string | null => (s.status === "completed" ? s.outcome : null);

describe("RUN_STATES", () => {
  it("has 8 distinct states", () => {
    expect(RUN_STATES).toHaveLength(8);
    expect(new Set(RUN_STATES.map((s) => `${s.status}/${outcomeOf(s)}`)).size).toBe(8);
  });
});

describe("canTransition", () => {
  it("agrees with the runs_transition trigger on every pair of states, published or not", async () => {
    const db = openDb(await migratedDb());
    const cases = RUN_STATES.flatMap((from) =>
      RUN_STATES.flatMap((to) => [false, true].map((published) => ({ from, to, published }))),
    );
    const mismatches: string[] = [];
    let id = 1000;
    for (const { from, to, published } of cases) {
      id += 1;
      await db.run("INSERT INTO runs (id) VALUES ($1)", [id]);
      if (from.status !== "running")
        await db.run("UPDATE runs SET status = $2, outcome = $3 WHERE id = $1", [id, from.status, outcomeOf(from)]);
      if (published)
        await db.run(
          "INSERT INTO issues (issue_date, revision, run_id, html) VALUES ('2026-09-18', $1::integer, $1::bigint, '')",
          [id],
        );
      let allowed = true;
      try {
        await db.run("UPDATE runs SET status = $2, outcome = $3 WHERE id = $1", [id, to.status, outcomeOf(to)]);
      } catch (e) {
        if ((e as { code?: string }).code !== "23514") throw e;
        allowed = false;
      }
      if (allowed !== canTransition(from, to, published))
        mismatches.push(`${JSON.stringify(from)} -> ${JSON.stringify(to)} published=${published}: trigger ${allowed}`);
    }
    expect(mismatches).toEqual([]);
  });
});

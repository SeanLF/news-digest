import { describe, expect, it } from "vitest";
import { openDb } from "../store/db.ts";
import { freshDb } from "../store/test-db.ts";
import { yesterdayHeadlines } from "./context.ts";

describe("yesterdayHeadlines", () => {
  it("lists each story of the last sent issue once, however many sources it cited", async () => {
    const db = openDb(await freshDb([300]));
    await db.run("UPDATE runs SET started_at='2026-09-24 10:25:00', status='completed', outcome='sent' WHERE id=300");
    await db.run(
      `INSERT INTO story_sources (run_id, headline, tier, source_id) VALUES
       (300, 'Big story', 'must_know', 'a'), (300, 'Big story', 'must_know', 'b'), (300, 'Big story', 'must_know', 'c'),
       (300, 'Brief', 'should_know', 'a')`,
    );
    expect(await yesterdayHeadlines(db, "2026-09-25 10:25:00")).toEqual([
      { headline: "Big story", tier: "must_know" },
      { headline: "Brief", tier: "should_know" },
    ]);
  });
});

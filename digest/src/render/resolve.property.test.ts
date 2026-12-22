import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Selections, Source, Story } from "./common.ts";
import { resolveArticleIds } from "./resolve.ts";

const POOL = Array.from({ length: 12 }, (_, i) => `A${i + 1}`);
const entry = fc.record({
  name: fc.string(),
  url: fc.webUrl(),
  bias: fc.constantFrom("left", "center", "right", "lean-left"),
  source_id: fc.string({ minLength: 1 }),
  original_title: fc.string(),
});
const index = fc
  .subarray(POOL)
  .chain((ids) => fc.tuple(...ids.map((id) => entry.map((e) => [id, e] as const))))
  .map((pairs) => Object.fromEntries(pairs));
const source: fc.Arbitrary<Source> = fc.constantFrom(...POOL).map((article_id) => ({ article_id }));
const story: fc.Arbitrary<Story> = fc.record({
  headline: fc.string(),
  sources: fc.array(source, { maxLength: 5 }),
});
const selections: fc.Arbitrary<Selections> = fc.record({
  must_know: fc.array(story, { maxLength: 6 }),
  should_know: fc.array(story, { maxLength: 8 }),
});

describe("resolveArticleIds", () => {
  it("leaves only sources that have a URL and an id in the index", async () => {
    await fc.assert(
      fc.property(selections, index, (sel, idx) => {
        const out = resolveArticleIds(sel, idx);
        for (const item of [...out.must_know, ...out.should_know])
          for (const s of item.sources) {
            expect(s.url).toBeTruthy();
            expect(Object.hasOwn(idx, s.article_id!)).toBe(true);
          }
      }),
    );
  });
  it("keeps a story if and only if at least one of its sources is in the index", async () => {
    await fc.assert(
      fc.property(selections, index, (sel, idx) => {
        const out = resolveArticleIds(sel, idx);
        for (const tier of ["must_know", "should_know"] as const) {
          const expected = sel[tier].filter((st) => st.sources.some((s) => Object.hasOwn(idx, s.article_id!)));
          expect(out[tier].map((st) => st.headline)).toEqual(expected.map((st) => st.headline));
        }
      }),
    );
  });
});

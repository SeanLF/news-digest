import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { TRUNCATED, fitSummary } from "./text.ts";

const SOURCE_CUT = /\s*(?:\.\.\.|…)$/;
const pieces = fc.constantFrom("a", "bc", "word", " ", "  ", "\n", "...", "…", "é", "😀", ".", "x".repeat(40));
const text = fc.oneof(
  fc.string({ maxLength: 3000 }),
  fc.array(pieces, { maxLength: 400 }).map((p) => p.join("")),
);
const max = fc.oneof(fc.integer({ min: 1, max: 40 }), fc.integer({ min: 1, max: 2000 }));
const points = (s: string) => Array.from(s).length;

function parts(input: string, m: number) {
  const out = fitSummary(input, m);
  const body = out.endsWith(TRUNCATED) ? out.slice(0, -TRUNCATED.length) : out;
  const base = input.replace(SOURCE_CUT, "");
  return { out, body, base };
}

describe("fitSummary", () => {
  it("returns the input, minus a source-cut ending, up to its end or a cut point: the output without the marker is a prefix of it", () => {
    fc.assert(
      fc.property(text, max, (input, m) => {
        const { body, base } = parts(input, m);
        expect(base.startsWith(body)).toBe(true);
      }),
    );
  });
  it("ends with the truncation marker whenever a non-empty output differs from the input", () => {
    fc.assert(
      fc.property(text, max, (input, m) => {
        const { out } = parts(input, m);
        if (out !== "" && out !== input) expect(out.endsWith(TRUNCATED)).toBe(true);
      }),
    );
  });
  it("is at most max code points long once the marker is removed", () => {
    fc.assert(
      fc.property(text, max, (input, m) => {
        const { body } = parts(input, m);
        expect(points(body)).toBeLessThanOrEqual(m);
      }),
    );
  });
});

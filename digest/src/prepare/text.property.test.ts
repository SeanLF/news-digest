import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { escapeHtml, fitSummary, unescapeHtml } from "./text.ts";

const SOURCE_CUT = /\s*(?:\.\.\.|…)$/;
const pieces = fc.constantFrom("a", "bc", "word", " ", "  ", "\n", "...", "…", "é", "😀", ".", "x".repeat(40));
const text = fc.oneof(
  fc.string({ maxLength: 3000 }),
  fc.array(pieces, { maxLength: 400 }).map((p) => p.join("")),
);
const max = fc.oneof(fc.integer({ min: 1, max: 40 }), fc.integer({ min: 1, max: 2000 }));
const points = (s: string) => Array.from(s).length;

function parts(input: string, m: number) {
  const { text: body, cut } = fitSummary(input, m);
  const base = input.replace(SOURCE_CUT, "");
  return { body, cut, base };
}

describe("fitSummary", () => {
  it("returns the input, minus a source-cut ending, up to its end or a cut point: the output without the marker is a prefix of it", async () => {
    await fc.assert(
      fc.property(text, max, (input, m) => {
        const { body, base } = parts(input, m);
        expect(base.startsWith(body)).toBe(true);
      }),
    );
  });
  it("reports a cut whenever a non-empty text differs from the input", async () => {
    await fc.assert(
      fc.property(text, max, (input, m) => {
        const { body, cut } = parts(input, m);
        if (body !== "" && body !== input) expect(cut).toBe(true);
      }),
    );
  });
  it("is at most max code points long once the marker is removed", async () => {
    await fc.assert(
      fc.property(text, max, (input, m) => {
        const { body } = parts(input, m);
        expect(points(body)).toBeLessThanOrEqual(m);
      }),
    );
  });
});

const entityish = fc
  .array(fc.constantFrom("a", "&", "<", ">", '"', "'", " ", "é", "amp;", "lt;", "#x27;", "&amp;", "&#x27;", "😀"), {
    maxLength: 60,
  })
  .map((p) => p.join(""));
const anyText = fc.oneof(fc.string({ maxLength: 200 }), entityish);

describe("unescapeHtml", () => {
  it("undoes escapeHtml for any text, including text that already looks escaped", async () => {
    await fc.assert(
      fc.property(anyText, (t) => {
        expect(unescapeHtml(escapeHtml(t))).toBe(t);
      }),
    );
  });
  it("escapes every special character, so escaped text holds none of & < > \" ' except as an entity", async () => {
    await fc.assert(
      fc.property(anyText, (t) => {
        expect(escapeHtml(t)).not.toMatch(/[<>"']|&(?!(?:amp|lt|gt|quot|#x27);)/);
      }),
    );
  });
});

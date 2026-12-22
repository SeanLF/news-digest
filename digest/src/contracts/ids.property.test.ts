import * as fc from "fast-check";
import { describe, it } from "vitest";
import { assertNoUrls, scrubUrls } from "./ids.ts";

const URLISH = [
  "http://",
  "https://",
  "//",
  "www.",
  ".com",
  ".org",
  "example.co.uk",
  "1.2.3.4",
  "/path?q=1&r=2#frag",
  ".",
  ",",
  ")",
  "(",
  '"',
  " ",
  "\n",
];
const urlishPieces = fc.array(fc.oneof(fc.constantFrom(...URLISH), fc.webUrl(), fc.domain(), fc.string()), {
  maxLength: 12,
});
const textWithUrls = fc
  .tuple(fc.string(), fc.webUrl({ withQueryParameters: true, withFragments: true }), fc.string())
  .map(([a, u, b]) => `${a} ${u} ${b}`);

describe("scrubUrls then assertNoUrls", () => {
  it("never throws for any string", async () => {
    await fc.assert(fc.property(fc.string(), (s) => assertNoUrls(scrubUrls(s))));
  });
  it("never throws for any unicode string", async () => {
    await fc.assert(fc.property(fc.string({ unit: "binary" }), (s) => assertNoUrls(scrubUrls(s))));
  });
  it("never throws for text with a web URL embedded", async () => {
    await fc.assert(fc.property(textWithUrls, (s) => assertNoUrls(scrubUrls(s))));
  });
  it("never throws for strings glued from URL-like pieces", async () => {
    await fc.assert(fc.property(urlishPieces, (parts) => assertNoUrls(scrubUrls(parts.join("")))));
  });
});

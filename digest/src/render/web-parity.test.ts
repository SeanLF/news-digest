import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { normalizeDocument } from "./normalized-dom.ts";
import { loadAssets, renderWeb, type RenderInput, type Selections } from "./render.ts";

const REPO = new URL("../../../", import.meta.url).pathname;
const assets = loadAssets({ templates: `${REPO}digest/templates`, design: `${REPO}design` });
const env = {
  digestName: "Digest",
  digestDomain: "news.example",
  archiveUrl: "https://news.example",
  authorName: "Sean",
  authorUrl: "https://author.example/",
};

const input = (name: string): RenderInput => ({
  selections: JSON.parse(
    readFileSync(new URL(`./fixtures/${name}_selections.json`, import.meta.url), "utf8"),
  ) as Selections,
  now: new Date("2026-09-18T10:42:40Z"),
  issueNo: 277,
  env,
  assets,
});

const expectedPath = (name: string) => new URL(`./fixtures/web-normalized/${name}.json`, import.meta.url);

describe("the web issue's elements, attributes, text and head match the recorded oracle", () => {
  for (const name of ["edge", "kitchensink", "run349"]) {
    it(`${name}: same head and body`, () => {
      const actual = normalizeDocument(renderWeb(input(name)));
      if (process.env["WEB_PARITY_WRITE"]) writeFileSync(expectedPath(name), `${JSON.stringify(actual, null, 1)}\n`);
      expect(actual).toEqual(JSON.parse(readFileSync(expectedPath(name), "utf8")));
    });
  }
});

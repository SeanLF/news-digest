import { readFileSync, writeFileSync } from "node:fs";
import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import { loadAssets, renderEmail, type RenderInput, type Selections } from "./render.ts";

const REPO = new URL("../../../", import.meta.url).pathname;
const assets = loadAssets({ templates: `${REPO}digest/templates`, design: `${REPO}design` });
const env = {
  digestName: "Digest",
  digestDomain: "news.example",
  archiveUrl: "https://news.example",
  authorName: "Sean",
  authorUrl: "https://author.example/",
};
const INLINE = new Set(["span", "a", "b", "i", "em", "strong", "u"]);

export function visible(html: string): { text: string; hrefs: string[] } {
  const { document } = parseHTML(html);
  for (const n of document.querySelectorAll("style,script,head")) n.remove();
  const walk = (n: Node): string => {
    if (n.nodeType === 3) return n.nodeValue ?? "";
    if (n.nodeType !== 1) return "";
    const inner = [...n.childNodes].map(walk).join("");
    return INLINE.has(n.nodeName.toLowerCase()) ? inner : ` ${inner} `;
  };
  const text = walk(document.body ?? document.documentElement)
    .replace(/[​-‍﻿]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const hrefs = [...document.querySelectorAll("a[href]")].map((a) => a.getAttribute("href") ?? "");
  return { text, hrefs };
}

const input = (name: string): RenderInput => ({
  selections: JSON.parse(
    readFileSync(new URL(`./fixtures/${name}_selections.json`, import.meta.url), "utf8"),
  ) as Selections,
  now: new Date("2026-09-18T10:42:40Z"),
  issueNo: 277,
  env,
  assets,
});

describe("the email's visible text and links match the recorded oracle", () => {
  for (const name of ["edge", "kitchensink", "run349"]) {
    it(`${name}: text and hrefs are those of the MJML render`, async () => {
      const path = new URL(`./fixtures/email-text/${name}.json`, import.meta.url);
      const actual = visible(await renderEmail(input(name)));
      if (process.env["EMAIL_PARITY_WRITE"]) writeFileSync(path, `${JSON.stringify(actual, null, 1)}\n`);
      expect(actual).toEqual(JSON.parse(readFileSync(path, "utf8")));
    });
  }
});

import { readFileSync, writeFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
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

type Node = { tag: string; attrs: Record<string, string> } | { text: string };

function normalize(root: Element): Node[] {
  const out: Node[] = [];
  const walk = (n: ChildNode) => {
    if (n.nodeType === 3) {
      const raw = n.nodeValue ?? "";
      const text = raw.replaceAll(/\s+/g, " ").trim();
      if (text) out.push({ text });
      else if (raw && !raw.includes("\n")) out.push({ text: " " });
      return;
    }
    if (n.nodeType !== 1) return;
    const el = n as Element;
    const attrs: Record<string, string> = {};
    for (const a of [...el.attributes].toSorted((x, y) => x.name.localeCompare(y.name))) attrs[a.name] = a.value;
    out.push({ tag: el.localName, attrs });
    for (const c of el.childNodes) walk(c);
  };
  walk(root);
  return out;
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

const expectedPath = (name: string) => new URL(`./fixtures/web-normalized/${name}.json`, import.meta.url);

describe("the web issue's elements, attributes, text and head match the recorded oracle", () => {
  for (const name of ["edge", "kitchensink", "run349"]) {
    it(`${name}: same head and body`, () => {
      const { document } = new JSDOM(renderWeb(input(name))).window;
      const actual = {
        doctype: document.doctype?.name ?? null,
        head: normalize(document.head),
        body: normalize(document.body),
        html: normalize(document.documentElement).slice(0, 1),
      };
      if (process.env["WEB_PARITY_WRITE"]) writeFileSync(expectedPath(name), `${JSON.stringify(actual, null, 1)}\n`);
      expect(actual).toEqual(JSON.parse(readFileSync(expectedPath(name), "utf8")));
    });
  }
});

import { AI_DISCLOSURE_LABEL, UNSUBSCRIBE_PLACEHOLDER } from "../src/render/email.ts";
import { loadAssets, renderEmail, type Story } from "../src/render/render.ts";

const story = (n: number): Story => ({
  headline: `Headline ${n}`,
  summary: `Summary ${n}.`,
  why_it_matters: `Why ${n}.`,
  sources: [{ name: "Example", url: `https://example.com/${n}`, bias: "center", source_id: "example" }],
});

const html = await renderEmail({
  selections: { must_know: [story(1)], should_know: [story(2)] },
  now: new Date("2026-09-18T10:42:40Z"),
  issueNo: 1,
  env: { digestDomain: "news.example", archiveUrl: "https://news.example", authorName: "Author", authorUrl: "https://author.example/" },
  assets: loadAssets({ templates: "/app/digest/templates", design: "/app/design" }),
});

if (!html.includes(AI_DISCLOSURE_LABEL) || !html.includes(UNSUBSCRIBE_PLACEHOLDER)) {
  console.error("the bundled worker rendered an email without its disclosure label or unsubscribe link");
  process.exit(1);
}
console.log(`email smoke: ${html.length} bytes`);

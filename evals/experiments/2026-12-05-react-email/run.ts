import { readFileSync, writeFileSync } from "node:fs";
const { renderEmail } = await import("../../../digest/src/render/email.ts");
const { loadAssets } = await import("../../../digest/src/render/common.ts");
const { renderEmailReact } = await import("./email.ts");
const assets = loadAssets({ templates: "/app/digest/templates", design: "/app/design" });
const RUNS = [341, 342, 343, 344, 345, 346, 347, 348, 349, 350, 351, 352, 353, 378];
const times: Record<string, { mjml: number; react: number }> = {};
for (const r of RUNS) {
  const input = {
    selections: JSON.parse(readFileSync(`/sel/${r}.json`, "utf8")),
    now: new Date("2026-11-01T10:42:40Z"),
    issueNo: 300,
    env: { digestName: "News Digest", digestDomain: "news.example", archiveUrl: "https://news.example", authorName: "A", authorUrl: "https://a.example/" },
    assets,
  };
  let t = performance.now();
  const m = await renderEmail(input);
  const tm = performance.now() - t;
  t = performance.now();
  const x = await renderEmailReact(input);
  const tr = performance.now() - t;
  writeFileSync(`/out/${r}.mjml.html`, m);
  writeFileSync(`/out/${r}.react.html`, x);
  times[r] = { mjml: Math.round(tm), react: Math.round(tr) };
  console.log(r, Buffer.byteLength(m), Buffer.byteLength(x), (Buffer.byteLength(x) / Buffer.byteLength(m)).toFixed(3), `${Math.round(tm)}ms`, `${Math.round(tr)}ms`);
}
writeFileSync(`/out/times.json`, JSON.stringify(times, null, 1));

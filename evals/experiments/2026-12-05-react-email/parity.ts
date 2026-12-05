import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const { parseHTML } = createRequire("/app/digest/package.json")("linkedom") as typeof import("linkedom");
const OUT = process.argv[2]!;
const RUNS = [341, 342, 343, 344, 345, 346, 347, 348, 349, 350, 351, 352, 353, 378];
const extract = (file: string) => {
  const { document } = parseHTML(readFileSync(file, "utf8"));
  for (const n of document.querySelectorAll("style,script,head")) n.remove();
  const INLINE = new Set(["span", "a", "b", "i", "em", "strong", "u"]);
  const walk = (n: any): string => {
    if (n.nodeType === 3) return n.nodeValue;
    if (n.nodeType !== 1) return "";
    const inner = [...n.childNodes].map(walk).join("");
    return INLINE.has(n.nodeName.toLowerCase()) ? inner : ` ${inner} `;
  };
  const text = walk(document.body ?? document.documentElement).replace(/[\u200b-\u200d\ufeff]/g, "").replace(/\s+/g, " ").trim();
  const hrefs = [...document.querySelectorAll("a[href]")].map((a) => a.getAttribute("href")!);
  const title = parseHTML(readFileSync(file, "utf8")).document.querySelectorAll("title").length;
  return { text, hrefs, title };
};
let allOk = true;
for (const r of RUNS) {
  const m = extract(`${OUT}/${r}.mjml.html`);
  const x = extract(`${OUT}/${r}.react.html`);
  const textOk = m.text === x.text;
  const hrefOk = JSON.stringify(m.hrefs) === JSON.stringify(x.hrefs);
  allOk &&= textOk && hrefOk;
  console.log(`${r} text=${textOk ? "identical" : "DIFFERS"} hrefs=${hrefOk ? "identical" : "DIFFERS"} (${m.hrefs.length}/${x.hrefs.length} links, titles ${m.title}/${x.title})`);
  if (!textOk) {
    let i = 0;
    while (m.text[i] === x.text[i]) i++;
    console.log(`  first text diff at ${i}:\n   mjml : ${JSON.stringify(m.text.slice(Math.max(0, i - 40), i + 80))}\n   react: ${JSON.stringify(x.text.slice(Math.max(0, i - 40), i + 80))}`);
  }
  if (!hrefOk) {
    const n = Math.max(m.hrefs.length, x.hrefs.length);
    let shown = 0;
    for (let i = 0; i < n && shown < 3; i++)
      if (m.hrefs[i] !== x.hrefs[i]) {
        console.log(`  href #${i}: mjml=${m.hrefs[i]} react=${x.hrefs[i]}`);
        shown++;
      }
  }
}
console.log(allOk ? "ALL IDENTICAL" : "DIFFERENCES FOUND");

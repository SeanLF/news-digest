import { JSDOM } from "jsdom";

export type NormalNode = { tag: string; attrs: Record<string, string> } | { text: string };

export interface NormalOptions {
  trimStyleSemicolon?: boolean;
  hoistedHead?: boolean;
}

export function normalize(root: Element, options: NormalOptions = {}): NormalNode[] {
  const out: NormalNode[] = [];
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
    for (const a of [...el.attributes].toSorted((x, y) => x.name.localeCompare(y.name))) {
      attrs[a.name] = options.trimStyleSemicolon && a.name === "style" ? a.value.replace(/;\s*$/, "") : a.value;
    }
    out.push({ tag: el.localName, attrs });
    for (const c of el.childNodes) walk(c);
  };
  walk(root);
  return out;
}

export function normalizeDocument(html: string, options: NormalOptions = {}) {
  const { document } = new JSDOM(html).window;
  return {
    doctype: document.doctype?.name ?? null,
    head: options.hoistedHead ? normalizeHoistedHead(document.head, options) : normalize(document.head, options),
    body: normalize(document.body, options),
    html: normalize(document.documentElement, options).slice(0, 1),
  };
}

export function normalizeFragment(html: string, options: NormalOptions = {}) {
  const { document } = new JSDOM(`<!DOCTYPE html><body>${html}`).window;
  return { fragment: normalize(document.body, options) };
}

const HOISTED = new Set(["meta", "link", "title"]);
const isHoisted = (el: Element): boolean => HOISTED.has(el.localName);

function normalizeHoistedHead(head: Element, options: NormalOptions): NormalNode[] {
  const children = [...head.children];
  return [
    ...normalize(head, options).slice(0, 1),
    ...children.filter(isHoisted).flatMap((c) => normalize(c, options)),
    ...children.filter((c) => !isHoisted(c)).flatMap((c) => normalize(c, options)),
  ];
}

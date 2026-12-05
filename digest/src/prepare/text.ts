import { decodeHTML } from "entities";

export function stripHtml(text: string): string {
  return decodeHTML(text.replace(/<[^>]+>/g, ""))
    .replace(/\s+/g, " ")
    .trim();
}

export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#x27;");
}

export const truncate = (text: string, n: number): string => Array.from(text).slice(0, n).join("");

export const isSafeUrl = (url: string): boolean => url.startsWith("http://") || url.startsWith("https://");

export function canonicalUrl(url: string): string {
  const s = url.trim();
  const m = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/([^/?#]*)([^?#]*)(\?[^#]*)?(#.*)?$/.exec(s);
  if (!m) return s;
  const [, scheme, host, path, query] = m;
  return `${scheme!.toLowerCase()}://${host!.toLowerCase()}${path!.replace(/\/+$/, "")}${query ?? ""}`;
}

export const estimateTokens = (text: string): number => Math.floor(Array.from(text).length / 4);

export const TRUNCATED = " [truncated]";
const SOURCE_CUT = /\s*(?:\.\.\.|…)$/;
const READ_MORE = /\s*Continue reading(?:\.\.\.|…)?$/;
const SENTENCE_END = /[.!?](?=\s|$)/g;

export const dropReadMore = (text: string): string => text.replace(READ_MORE, "");

export function fitSummary(text: string, max: number): string {
  const sourceCut = SOURCE_CUT.test(text);
  const chars = Array.from(sourceCut ? text.replace(SOURCE_CUT, "") : text);
  if (!sourceCut && chars.length <= max) return text;
  const overCap = chars.length > max;
  const window = chars.slice(0, max).join("");
  const ends = [...window.matchAll(SENTENCE_END)];
  const last = ends.at(-1);
  if (last) return window.slice(0, last.index + 1) + TRUNCATED;
  if (!overCap || /\s/.test(chars[max] ?? "")) return window.trimEnd() + TRUNCATED;
  const space = window.search(/\s\S*$/);
  return (space > 0 ? window.slice(0, space) : window).trimEnd() + TRUNCATED;
}

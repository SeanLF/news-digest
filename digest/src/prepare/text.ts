import { decodeHTML } from "entities";

export function stripHtml(text: string): string {
  return decodeHTML(text.replace(/<[^>]+>/g, ""))
    .replace(/\s+/g, " ")
    .trim()
    .normalize("NFC");
}

export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#x27;");
}

const ENTITY_CHAR: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#x27;": "'" };

export const unescapeHtml = (text: string): string =>
  text.replace(/&(?:amp|lt|gt|quot|#x27);/g, (e) => ENTITY_CHAR[e]!);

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

const SOURCE_CUT = /\s*(?:\.\.\.|…)$/;
const READ_MORE = /\s*Continue reading(?:\.\.\.|…)?$/;

export const dropReadMore = (text: string): string => text.replace(READ_MORE, "");

export function fitSummary(text: string, max: number): { text: string; cut: boolean } {
  const sourceCut = SOURCE_CUT.test(text);
  const chars = Array.from(sourceCut ? text.replace(SOURCE_CUT, "") : text);
  if (chars.length <= max) return { text: chars.join(""), cut: sourceCut && chars.length > 0 };
  const window = chars.slice(0, max).join("");
  if (/\s/.test(chars[max]!)) return { text: window.trimEnd(), cut: true };
  const space = window.search(/\s\S*$/);
  return { text: (space > 0 ? window.slice(0, space) : window).trimEnd(), cut: true };
}

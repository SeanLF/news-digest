import { canonicalUrl } from "../prepare/text.ts";

export interface Restored {
  updates: { id: number; summary: string }[];
  unchanged: number;
  changed: number;
  missing: number;
}

export function restoredSummaries(
  stored: { id: number; url: string; summary: string | null }[],
  live: { url: string; summary: string | null }[],
): Restored {
  const byUrl = new Map(live.map((a) => [canonicalUrl(a.url), a.summary ?? ""]));
  const out: Restored = { updates: [], unchanged: 0, changed: 0, missing: 0 };
  for (const s of stored) {
    const now = byUrl.get(canonicalUrl(s.url));
    const was = s.summary ?? "";
    if (now === undefined) out.missing++;
    else if (now === was) out.unchanged++;
    else if (now.startsWith(was)) out.updates.push({ id: s.id, summary: now });
    else out.changed++;
  }
  return out;
}

import { z } from "zod";
import { log } from "../log.ts";
import type { LinkTrace } from "./link.ts";
import type { ThreadStore } from "./store.ts";
import { cited, cleanQuestions } from "./text.ts";

export interface Art {
  title: string;
  summary: string;
  body?: string;
}
export type Arts = ReadonlyMap<string, Art>;

const SUMMARY_CHARS = 400;
const head = (s: string, n = SUMMARY_CHARS): string => {
  const cps = Array.from(s);
  return cps.length <= n ? s : cps.slice(0, n).join("");
};

const ENTITY = /[A-Z][A-Za-z'&.-]+(?:\s+[A-Z][A-Za-z'&.-]+)*/g;
const LB_STOP = new Set([
  "the",
  "a",
  "an",
  "this",
  "that",
  "these",
  "those",
  "it",
  "its",
  "their",
  "his",
  "her",
  "our",
  "your",
  "new",
  "but",
  "and",
  "for",
]);
const stripEnds = (w: string): string => w.replace(/^[.'&]+|[.'&]+$/g, "");

export function articleSignature(art: Art): Set<string> {
  const sig = new Set<string>();
  for (const ent of `${art.title} ${head(art.summary)}`.match(ENTITY) ?? [])
    for (const raw of ent.toLowerCase().split(/[\s-]+/)) {
      const w = stripEnds(raw);
      if (Array.from(w).length >= 3 && !LB_STOP.has(w)) sig.add(w);
    }
  return sig;
}

const jaccard = (a: Set<string>, b: Set<string>): number => {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  const union = a.size + b.size - inter;
  return union ? inter / union : 0;
};

function hubEntities(sigs: Map<string, Set<string>>, maxDf: number): Set<string> {
  const counts = new Map<string, number>();
  for (const sig of sigs.values()) for (const t of sig) counts.set(t, (counts.get(t) ?? 0) + 1);
  return new Set([...counts].filter(([, c]) => c / sigs.size > maxDf).map(([t]) => t));
}

export function expandNeighbourhood(
  seedIds: string[],
  arts: Arts,
  threshold: number,
  maxExtra: number,
  hubMaxDf = 0.12,
): string[] {
  const sigs = new Map([...arts].map(([id, a]) => [id, articleSignature(a)]));
  const hubs = sigs.size >= 30 ? hubEntities(sigs, hubMaxDf) : new Set<string>();
  const disc = new Map([...sigs].map(([id, s]) => [id, new Set([...s].filter((t) => !hubs.has(t)))]));
  const seed = seedIds.filter((a) => arts.has(a));
  const seedSigs = seed.map((a) => disc.get(a)!).filter((s) => s.size > 0);
  if (!seedSigs.length) return [...seedIds];
  const seedSet = new Set(seed);
  const scored: [number, string][] = [];
  for (const id of arts.keys()) {
    if (seedSet.has(id)) continue;
    const best = Math.max(0, ...seedSigs.map((s) => jaccard(disc.get(id)!, s)));
    if (best >= threshold) scored.push([best, id]);
  }
  scored.sort((x, y) => y[0] - x[0] || (y[1] < x[1] ? -1 : y[1] > x[1] ? 1 : 0));
  return [...seedIds, ...scored.slice(0, maxExtra).map(([, id]) => id)];
}

export function bundle(articleIds: string[], arts: Arts): string {
  return articleIds
    .flatMap((a) => {
      const art = arts.get(a);
      return art ? [`${a}: ${art.title}\n   ${art.summary}${art.body ? `\n\n${art.body}` : ""}`] : [];
    })
    .join("\n\n");
}

export interface Topic {
  headlines: string[];
  today: string | undefined;
}

export function topicOf(trace: Partial<LinkTrace>, threadId: number): Topic {
  return {
    headlines: trace.candidates?.find((c) => c.thread_id === threadId)?.recent_labels ?? [],
    today: trace.stories?.find((s) => s.proposed_thread === threadId && s.refused === null)?.label,
  };
}

export function synthesisPrompt(
  recentUpdates: string[],
  openQuestions: string[],
  articleIds: string[],
  arts: Arts,
  topic: Topic = { headlines: [], today: undefined },
): string {
  const about = [
    ...(topic.headlines.length ? [`THREAD: ${topic.headlines.join(" -> ")}`] : []),
    ...(topic.today ? [`TODAY'S ENTRY: ${topic.today}`] : []),
  ];
  const opening = about.length ? `${about.join("\n")}\n\n` : "";
  const updates = recentUpdates.map((u) => `- ${u}`).join("\n") || "(no earlier facts are on record for this thread)";
  const questions = openQuestions.map((q) => `- ${q}`).join("\n") || "(none yet)";
  return `${opening}RECENT UPDATES:\n${updates}\nOPEN QUESTIONS:\n${questions}\n\nTODAY'S SOURCE ARTICLES:\n${bundle(articleIds, arts)}`;
}

export type Installment = Record<string, unknown>;
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export const whatsNewOf = (inst: Installment): unknown[] => list(inst["whats_new"]);

export const InstallmentSchema = z.object({
  whats_new: z.array(z.object({ fact: z.string(), sources: z.array(z.string()) })),
  resolved: z.array(z.object({ question: z.string(), how: z.string() })),
  new_questions: z.array(z.string()),
  still_open: z.array(z.string()),
});

export const AuditSchema = z.object({
  verdicts: z.array(z.object({ id: z.number().int(), supported: z.boolean(), issue: z.string().optional() })),
});
export type Audit = z.infer<typeof AuditSchema>;

export function auditPrompt(whatsNew: unknown[], arts: Arts): string {
  const seen: string[] = [];
  const claims = whatsNew.map((f, i) => {
    if (!isObject(f)) throw new Error(`fact ${i + 1} is not an object`);
    const sources = f["sources"] === undefined ? [] : f["sources"];
    if (typeof sources !== "string" && !Array.isArray(sources))
      throw new Error(`fact ${i + 1} has sources that are not a list`);
    const ids = (typeof sources === "string" ? Array.from(sources) : sources).flatMap((s) =>
      typeof s === "string" && arts.has(s) ? [s] : [],
    );
    for (const id of ids) if (!seen.includes(id)) seen.push(id);
    const fact = f["fact"] === undefined ? "" : typeof f["fact"] === "string" ? f["fact"] : JSON.stringify(f["fact"]);
    return `CLAIM ${i + 1}: ${fact}\nCITED SOURCE(S): ${ids.length ? ids.map((id) => `[${id}]`).join(" ") : "(none cited)"}`;
  });
  const sources = seen.map((id) => {
    const a = arts.get(id)!;
    return `[${id}] ${a.title}. ${a.summary}${a.body ? `\n\n${a.body}` : ""}`;
  });
  return `${claims.join("\n\n")}\n\nSOURCES:\n\n${sources.join("\n\n") || "(none)"}`;
}

const claimIds = (n: number): number[] => Array.from({ length: n }, (_, i) => i + 1);

export function answerFor(audit: Audit, n: number): boolean[] | undefined {
  const byId = new Map(audit.verdicts.map((v) => [v.id, v.supported]));
  if (audit.verdicts.length !== n || byId.size !== n || !claimIds(n).every((i) => byId.has(i))) return undefined;
  return claimIds(n).map((i) => byId.get(i)!);
}

export const auditReask = (problem: string, n: number): string =>
  `\n\nIMPORTANT: an earlier attempt at these exact claims came back unusable (${problem}). Return EXACTLY ${n} verdicts, ids 1 through ${n}, one per CLAIM above, each carrying "supported": true or false.`;

export function describeMismatch(audit: Audit, n: number): string {
  const ids = new Set(audit.verdicts.map((v) => v.id));
  const missing = claimIds(n).filter((i) => !ids.has(i));
  return `verdicts missing/misaligned for claim(s) ${missing.length ? JSON.stringify(missing) : "none"} (${audit.verdicts.length} verdict(s), ids ${JSON.stringify([...ids].toSorted((a, b) => a - b))})`;
}

export function offThread(facts: unknown[], own: Set<string>, others: Set<string>): boolean[] {
  return facts.map((f) => {
    const ids = isObject(f) ? cited(f["sources"]) : [];
    return !ids.some((id) => own.has(id)) && ids.some((id) => others.has(id));
  });
}

export async function applyInstallment(
  store: ThreadStore,
  threadId: number,
  openNow: string[],
  installment: Installment,
  supported: boolean[],
  runId: number,
): Promise<Installment> {
  const whatsNew = whatsNewOf(installment);
  const kept = whatsNew.filter((_, i) => supported[i] === true);
  const citedIds = [...new Set(whatsNew.flatMap((f) => (isObject(f) ? cited(f["sources"]) : [])))].toSorted();
  const verified = { ...installment, whats_new: kept, cited_ids: citedIds };
  const open = new Set(openNow);
  for (const r of list(installment["resolved"])) {
    if (!isObject(r)) throw new Error(`thread ${threadId}: a resolved entry is not an object`);
    const question = typeof r["question"] === "string" ? r["question"] : "";
    if (open.has(question))
      await store.resolveQuestion(threadId, question, runId, typeof r["how"] === "string" ? r["how"] : "");
  }
  const fresh = list(installment["new_questions"]).filter((q): q is string => typeof q === "string");
  if (fresh.length && JSON.stringify(cleanQuestions(fresh, citedIds)) !== JSON.stringify(fresh))
    log.warn({
      stage: "threads",
      warning: "a new question cites an article id inline; the public ledger will suppress it",
      thread_id: threadId,
    });
  if (fresh.length) await store.addQuestions(threadId, fresh, runId);
  await store.setUpdateContent(threadId, runId, JSON.stringify(verified));
  return verified;
}

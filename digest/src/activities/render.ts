import { ApplicationFailure } from "@temporalio/common";
import { parse } from "csv-parse/sync";
import { log } from "../log.ts";
import { indexRow, type IndexEntry, type Source } from "../prepare/prepare.ts";
import {
  applyDecodedLinks,
  attachThreads,
  issueNumber,
  renderEmail,
  renderMarkdown,
  renderWeb,
  resolveArticleIds,
  type RenderAssets,
  type RenderEnv,
  type Selections,
  type ThreadContext,
} from "../render/render.ts";
import type { ArtifactStore, Pointer } from "../store/artifacts.ts";
import { loadCorpus } from "../store/corpus.ts";
import { openDb } from "../store/db.ts";
import { DECODED_LINKS, THREAD_CONTEXT } from "./index.ts";

export const WEB_OUTPUT = "digest.html";
export const EMAIL_OUTPUT = "email.html";
export const MARKDOWN_OUTPUT = "digest.md";
export const RENDER_CONTEXT = "render_context.json";
interface RenderContext {
  renderedAt: string;
  issueNo: number;
}

export interface RenderDeps {
  store: ArtifactStore;
  dbUrl: string;
  assets: RenderAssets;
  env: RenderEnv;
  now?: () => Date;
}

export function renderActivity(deps: RenderDeps) {
  const { store } = deps;
  const optional = async (p: Pointer, name: string): Promise<unknown> => {
    if (p.name !== name) throw new Error(`render takes ${name}, not ${p.name}`);
    return (await store.find(p.runId, p.name)) ? JSON.parse(await store.get(p)) : undefined;
  };
  const write = async (runId: number, name: string, text: string): Promise<Pointer> => {
    const existing = await store.find(runId, name);
    if (existing && (await store.get(existing)) !== text) await store.quarantine(runId, name);
    return store.put(runId, name, text);
  };
  return async (
    runId: number,
    selectionsPtr: Pointer,
    threads: Pointer,
    gnews: Pointer,
  ): Promise<{ html: Pointer; email: Pointer }> => {
    let selections = JSON.parse(await store.get(selectionsPtr)) as Selections;
    const sourcesPtr = await store.find(runId, "sources.csv");
    if (!sourcesPtr)
      throw ApplicationFailure.nonRetryable(`run ${runId} has no sources.csv; fetch has not run`, "MissingInput");
    const catalogue = new Map(
      parse<Source>(await store.get(sourcesPtr), { columns: true, skip_empty_lines: true }).map((s) => [s.id, s]),
    );
    const index: Record<string, IndexEntry> = {};
    for (const a of await loadCorpus(store, runId, { fulltext: false })) {
      const source = catalogue.get(a.sourceId);
      if (!source)
        throw ApplicationFailure.nonRetryable(
          `run ${runId}: article ${a.id} is from source ${a.sourceId}, which is not in the run's sources.csv`,
          "MissingInput",
        );
      index[a.id] = indexRow(a, source);
    }
    const fulltext: Record<string, { text: string }> = {};
    for (const a of await loadCorpus(store, runId))
      if (a.ninjs.bodies?.[0]) fulltext[a.id] = { text: a.ninjs.bodies[0].value };
    selections = resolveArticleIds(selections, index, fulltext);
    const links = (await optional(gnews, DECODED_LINKS)) as Record<string, string> | undefined;
    if (links) selections = applyDecodedLinks(selections, links);
    const contexts = (await optional(threads, THREAD_CONTEXT)) as Record<string, ThreadContext> | undefined;
    if (contexts) selections = attachThreads(selections, contexts);

    const ctxPtr = await store.find(runId, RENDER_CONTEXT);
    let ctx: RenderContext;
    if (ctxPtr) ctx = JSON.parse(await store.get(ctxPtr)) as RenderContext;
    else {
      const now = (deps.now ?? (() => new Date()))();
      ctx = {
        renderedAt: now.toISOString(),
        issueNo: await issueNumber(openDb(deps.dbUrl), now.toISOString().slice(0, 10)),
      };
      await store.put(runId, RENDER_CONTEXT, JSON.stringify(ctx));
    }
    const input = {
      selections,
      now: new Date(ctx.renderedAt),
      issueNo: ctx.issueNo,
      env: deps.env,
      assets: deps.assets,
    };
    const html = await write(runId, WEB_OUTPUT, renderWeb(input));
    const email = await write(runId, EMAIL_OUTPUT, await renderEmail(input));
    await write(runId, MARKDOWN_OUTPUT, renderMarkdown(input));
    log.info({
      stage: "render",
      runId,
      mustKnow: selections.must_know.length,
      shouldKnow: selections.should_know.length,
      threads: contexts !== undefined,
      decodedLinks: links !== undefined,
    });
    return { html, email };
  };
}

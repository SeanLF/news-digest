import type { ArtifactStore, Pointer } from "./artifacts.ts";

export async function reusable(
  store: ArtifactStore,
  runId: number,
  name: string,
  key: string,
  valid: (text: string) => boolean,
  force: boolean,
): Promise<Pointer | undefined> {
  if (force) return undefined;
  const pointer = await store.find(runId, name);
  if (!pointer) return undefined;
  const stored = await store.inputKeyOf(runId, name);
  if (stored === null || stored === key) {
    let ok = false;
    try {
      ok = valid(await store.get(pointer));
    } catch {
      ok = false;
    }
    if (ok) return pointer;
  }
  await store.quarantine(runId, name);
  return undefined;
}

export async function storeOutput(
  store: ArtifactStore,
  runId: number,
  name: string,
  text: string,
  key: string,
  force: boolean,
): Promise<Pointer> {
  return force ? store.replace(runId, name, text, key) : store.put(runId, name, text, key);
}

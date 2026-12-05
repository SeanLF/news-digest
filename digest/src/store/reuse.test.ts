import { describe, expect, it } from "vitest";
import { ArtifactStore } from "./artifacts.ts";
import { reusable, storeOutput } from "./reuse.ts";
import { freshDb } from "./test-db.ts";

const ok = (t: string) => t.startsWith("good");
const bad = () => false;

describe("reusable", () => {
  it("force returns nothing and leaves the stored output alone", async () => {
    const s = new ArtifactStore(await freshDb());
    await storeOutput(s, 300, "recap.txt", "good", "k1", false);
    expect(await reusable(s, 300, "recap.txt", "k1", ok, true)).toBeUndefined();
    expect(await s.statuses(300, "recap.txt")).toEqual(["current"]);
  });
  it("no current artifact returns nothing", async () => {
    const s = new ArtifactStore(await freshDb());
    expect(await reusable(s, 300, "recap.txt", "k1", ok, false)).toBeUndefined();
  });
  it("the same key and a valid output is reused", async () => {
    const s = new ArtifactStore(await freshDb());
    const p = await storeOutput(s, 300, "recap.txt", "good", "k1", false);
    expect(await reusable(s, 300, "recap.txt", "k1", ok, false)).toEqual(p);
  });
  it("the same key and an invalid output is quarantined", async () => {
    const s = new ArtifactStore(await freshDb());
    await storeOutput(s, 300, "recap.txt", "good", "k1", false);
    expect(await reusable(s, 300, "recap.txt", "k1", bad, false)).toBeUndefined();
    expect(await s.statuses(300, "recap.txt")).toEqual(["quarantined"]);
  });
  it("an output stored without a key is reused when valid", async () => {
    const s = new ArtifactStore(await freshDb());
    const p = await s.put(300, "recap.txt", "good");
    expect(await s.inputKeyOf(300, "recap.txt")).toBeNull();
    expect(await reusable(s, 300, "recap.txt", "k1", ok, false)).toEqual(p);
  });
  it("an output stored without a key is quarantined when invalid", async () => {
    const s = new ArtifactStore(await freshDb());
    await s.put(300, "recap.txt", "bad");
    expect(await reusable(s, 300, "recap.txt", "k1", ok, false)).toBeUndefined();
    expect(await s.statuses(300, "recap.txt")).toEqual(["quarantined"]);
  });
  it("an output that does not even parse is quarantined, not thrown", async () => {
    const s = new ArtifactStore(await freshDb());
    await s.put(300, "recap.txt", "{");
    expect(await reusable(s, 300, "recap.txt", "k1", (t) => !!JSON.parse(t), false)).toBeUndefined();
    expect(await s.statuses(300, "recap.txt")).toEqual(["quarantined"]);
  });
  it("a different key is quarantined even when the output is valid", async () => {
    const s = new ArtifactStore(await freshDb());
    await storeOutput(s, 300, "recap.txt", "good", "k1", false);
    expect(await reusable(s, 300, "recap.txt", "k2", ok, false)).toBeUndefined();
    expect(await s.statuses(300, "recap.txt")).toEqual(["quarantined"]);
  });
});

describe("storeOutput", () => {
  it("stores the key, and force replaces the output and its key", async () => {
    const s = new ArtifactStore(await freshDb());
    await storeOutput(s, 300, "recap.txt", "one", "k1", false);
    expect(await s.inputKeyOf(300, "recap.txt")).toBe("k1");
    await storeOutput(s, 300, "recap.txt", "two", "k2", true);
    expect(await s.content(300, "recap.txt")).toBe("two");
    expect(await s.inputKeyOf(300, "recap.txt")).toBe("k2");
  });
  it("force with the same content still records the new key", async () => {
    const s = new ArtifactStore(await freshDb());
    await storeOutput(s, 300, "recap.txt", "one", "k1", false);
    await storeOutput(s, 300, "recap.txt", "one", "k2", true);
    expect(await s.inputKeyOf(300, "recap.txt")).toBe("k2");
  });
});

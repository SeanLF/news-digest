import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { agentsWith } from "./agent-overrides.ts";

describe("replay provider", () => {
  it("an override naming an unknown stage leaves no copied directory behind", () => {
    const parent = mkdtempSync(join(tmpdir(), "overrides-test-"));
    try {
      expect(() =>
        agentsWith(new URL("../../agents/", import.meta.url).pathname, { selekt: { effort: "high" } }, parent),
      ).toThrow(/selekt/);
      expect(readdirSync(parent)).toEqual([]);
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  });
});

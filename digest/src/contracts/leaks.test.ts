import { describe, expect, it } from "vitest";
import { leaksInternalId, stripInternalIds } from "./leaks.ts";

describe("story ids are internal ids", () => {
  it("a story id group is a leak, as an article id group is", () => {
    expect(leaksInternalId("Talks resumed (S3).")).toBe(true);
    expect(leaksInternalId("Talks resumed [S1, S2].")).toBe(true);
    expect(leaksInternalId("Talks resumed (A1 and S2).")).toBe(true);
    expect(leaksInternalId("Samsung's Galaxy S24 sold out.")).toBe(false);
  });
  it("strips a story id group exactly as it strips an article id group", () => {
    expect(stripInternalIds("NYT (S3)")).toBe("NYT");
    expect(stripInternalIds("Talks resumed [S1, S2] overnight")).toBe(
      stripInternalIds("Talks resumed [A1, A2] overnight"),
    );
    expect(stripInternalIds("Galaxy S24")).toBe("Galaxy S24");
  });
});

import { describe, expect, it } from "vitest";
import { restoredSummaries } from "./refetch.js";

describe("restoring a stored run's cut summaries from a later fetch of the same feeds", () => {
  const stored = [
    { id: 1, url: "https://EX.com/a/", summary: "Le gouvernement se dit prêt à n" },
    { id: 2, url: "https://ex.com/b", summary: "Short and whole." },
    { id: 3, url: "https://ex.com/c", summary: "The item changed since" },
    { id: 4, url: "https://ex.com/gone", summary: "Rolled off the feed" },
  ];
  const live = [
    { url: "https://ex.com/a", summary: "Le gouvernement se dit prêt à négocier sur le budget." },
    { url: "https://ex.com/b", summary: "Short and whole." },
    { url: "https://ex.com/c", summary: "A rewritten summary" },
  ];

  it("takes the live summary only for an item it extends, matched by canonical URL (case of the host, a trailing slash)", () => {
    expect(restoredSummaries(stored, live)).toEqual({
      updates: [{ id: 1, summary: "Le gouvernement se dit prêt à négocier sur le budget." }],
      unchanged: 1,
      changed: 1,
      missing: 1,
    });
  });
});

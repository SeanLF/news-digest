import { describe, expect, it } from "vitest";
import { talksAboutSource } from "./source-talk.ts";

describe("talksAboutSource", () => {
  it.each([
    "The headline gives no detail on who fired or on damage",
    "The article's summary does not say what came of the talks.",
    "The report gives no further detail on what Rubio said.",
    "according to a truncated report.",
    "its summary is cut off.",
    "The available report gives no further detail on the terms or timetable.",
    "the source text is cut off before further detail.",
    "though the sole source here gives no further detail to confirm it.",
  ])("a field that talks about its source text matches: %s", (text) => {
    expect(talksAboutSource(text)).toBe(true);
  });
  it.each([
    "though she did not specify the cap",
    "Trump says Canada tariff deal is coming 'soon' but gives no details, as US accuses Ottawa of midterm",
    "if NATO tries to cut off Kaliningrad",
    "according to sources cited in a Reuters exclusive",
    "Germany and France urge EU tool to cut off states from single market quickly",
  ])("news about a person or a cut-off that is not the source does not match: %s", (text) => {
    expect(talksAboutSource(text)).toBe(false);
  });
});

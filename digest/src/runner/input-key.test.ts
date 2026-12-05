import { describe, expect, it } from "vitest";
import { inputMessage } from "../render/model/message.ts";
import { stageInputKey } from "./input-key.ts";
import type { StageSpec } from "./prompt.ts";

const spec: StageSpec = {
  name: "select",
  model: "m1",
  thinking: "adaptive",
  tools: ["Read"],
  body: "Body {{CURRENT_DATE}}",
};
const files = new Map([
  ["a.csv", "A"],
  ["b.csv", "B"],
]);
const key = (o: { spec?: StageSpec; today?: string; files?: Map<string, string>; note?: string } = {}) =>
  stageInputKey(o.spec ?? spec, o.today ?? "2026-09-18", o.files ?? files, inputMessage("<input>", o.note));

describe("stageInputKey", () => {
  it("is a sha256 hex that does not depend on file order", () => {
    expect(key()).toMatch(/^[0-9a-f]{64}$/);
    expect(key({ files: new Map([...files].toReversed()) })).toBe(key());
  });
  it("does not change with the temp dir because the message is built on a fixed placeholder", () => {
    expect(stageInputKey(spec, "2026-09-18", files, inputMessage("<input>"))).toBe(key());
    expect(stageInputKey(spec, "2026-09-18", files, inputMessage("/tmp/select-300-abc"))).not.toBe(key());
  });
  it("changes with any file's content", () => {
    expect(key({ files: new Map([...files, ["b.csv", "B2"]]) })).not.toBe(key());
  });
  it("changes with a file's name", () => {
    expect(
      key({
        files: new Map([
          ["a.csv", "A"],
          ["c.csv", "B"],
        ]),
      }),
    ).not.toBe(key());
  });
  it("changes with the note", () => {
    expect(key({ note: "prefer X" })).not.toBe(key());
  });
  it("changes with the spec body", () => {
    expect(key({ spec: { ...spec, body: "Other" } })).not.toBe(key());
  });
  it("changes with the model, thinking, tools and effort", () => {
    expect(key({ spec: { ...spec, model: "m2" } })).not.toBe(key());
    expect(key({ spec: { ...spec, thinking: "disabled" } })).not.toBe(key());
    expect(key({ spec: { ...spec, tools: ["Read", "Grep"] } })).not.toBe(key());
    expect(key({ spec: { ...spec, effort: "high" } })).not.toBe(key());
  });
  it("changes with today", () => {
    expect(key({ today: "2026-09-19" })).not.toBe(key());
  });
});

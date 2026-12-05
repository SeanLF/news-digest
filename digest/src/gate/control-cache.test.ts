import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  JUDGE_CODE,
  cachedControl,
  judgeFiles,
  judgeKey,
  judgeProviders,
  parseControlLines,
  planControls,
  providerFilter,
  settleControls,
  type ControlLine,
} from "./control-cache.ts";
import type { Plant } from "./plant.ts";

const config = `
prompts: [file://../dist/gate/judge-prompt.js]
providers:
  - id: anthropic:claude-agent-sdk
    label: claude-opus-5-5
    config: { model: claude-opus-5-5 }
  - id: openai:codex-sdk
    label: codex
`;
const versions = {
  promptfoo: "0.126.0",
  "@anthropic-ai/claude-agent-sdk": "0.3.332",
  "@openai/codex-sdk": "0.169.1",
  codex: "0.169.1",
};
const files = { "gate/judges.yaml": config, "gate/rubric.md": "# rubric" };
const claude = { id: "anthropic:claude-agent-sdk", label: "claude-opus-5-5" };
const codex = { id: "openai:codex-sdk", label: "codex" };
const key = (provider = claude, f: Record<string, string> = files, v: Record<string, string> = versions) =>
  judgeKey({ provider, files: f, versions: v, fixture: "day-345" });

describe("judgeProviders", () => {
  it("reads each judge's provider id and label from the judges config", () => {
    expect(judgeProviders(config)).toEqual([claude, codex]);
  });
});

describe("judgeKey", () => {
  it("is stable for the same judge and changes with the config, the rubric or the control fixture", () => {
    expect(key()).toBe(key());
    expect(key()).toMatch(/^[0-9a-f]{16}$/);
    expect(key(claude, { ...files, "gate/rubric.md": "# rubric v2" })).not.toBe(key());
    expect(key(claude, { ...files, "gate/judges.yaml": `${config}#` })).not.toBe(key());
    expect(judgeKey({ provider: claude, files, versions, fixture: "day-349" })).not.toBe(key());
  });
  it("changes with the judge's own SDK, CLI and promptfoo versions and not with the other family's", () => {
    expect(key(claude, files, { ...versions, "@anthropic-ai/claude-agent-sdk": "0.3.333" })).not.toBe(key());
    expect(key(codex, files, { ...versions, "@anthropic-ai/claude-agent-sdk": "0.3.333" })).toBe(key(codex));
    expect(key(codex, files, { ...versions, codex: "0.170.0" })).not.toBe(key(codex));
    expect(key(claude, files, { ...versions, codex: "0.170.0" })).toBe(key());
    expect(key(codex, files, { ...versions, promptfoo: "0.127.0" })).not.toBe(key(codex));
  });
  it("refuses a judge provider whose versions it does not know, and a version that is missing", () => {
    expect(() => key({ id: "openai:chat", label: "gpt" })).toThrow(/openai:chat/);
    expect(() => key(codex, files, { promptfoo: "0.126.0", "@openai/codex-sdk": "0.169.1" })).toThrow(/codex/);
  });
});

const line = (over: Partial<ControlLine>): ControlLine => ({
  date: "2026-11-18T18:01:52Z",
  sha: "eb77b283",
  judge: "codex",
  key: "k1",
  fixture: "day-345",
  reps: 3,
  caught: 9,
  total: 9,
  recall: 1,
  pass: true,
  ...over,
});

describe("cachedControl", () => {
  it("returns the latest control for the judge and key when it passed with at least the reps asked for", () => {
    const lines = [line({ sha: "a" }), line({ sha: "b" }), line({ judge: "claude-opus-5-5", sha: "c" })];
    expect(cachedControl(lines, "codex", "k1", 3)?.sha).toBe("b");
    expect(cachedControl(lines, "codex", "k2", 3)).toBeUndefined();
    expect(cachedControl(lines, "codex", "k1", 5)).toBeUndefined();
  });
  it("is shadowed by a later failing control for the same key", () => {
    expect(cachedControl([line({}), line({ pass: false, caught: 0, recall: 0 })], "codex", "k1", 3)).toBeUndefined();
  });
});

describe("parseControlLines", () => {
  it("reads one control per line and skips blank lines", () => {
    expect(parseControlLines(`${JSON.stringify(line({}))}\n\n${JSON.stringify(line({ sha: "x" }))}\n`)).toHaveLength(2);
    expect(parseControlLines("")).toEqual([]);
  });
});

describe("planControls", () => {
  const keys = { "claude-opus-5-5": "kc", codex: "k1" };
  it("runs the control only for the judges with no passing control for their key", () => {
    const plan = planControls({
      judges: ["claude-opus-5-5", "codex"],
      keys,
      lines: [line({})],
      reps: 3,
      force: false,
      fixture: "day-345",
    });
    expect(plan.need).toEqual(["claude-opus-5-5"]);
    expect(plan.cached.codex?.sha).toBe("eb77b283");
  });
  it("runs it for every judge when forced", () => {
    const plan = planControls({
      judges: ["claude-opus-5-5", "codex"],
      keys,
      lines: [line({})],
      reps: 3,
      force: true,
      fixture: "day-345",
    });
    expect(plan.need).toEqual(["claude-opus-5-5", "codex"]);
    expect(plan.cached).toEqual({});
  });
});

describe("providerFilter", () => {
  it("matches exactly the named judges' labels, regex characters escaped", () => {
    const re = new RegExp(providerFilter(["claude-opus-5.5", "codex"]));
    expect(re.test("codex")).toBe(true);
    expect(re.test("claude-opus-5.5")).toBe(true);
    expect(re.test("claude-opus-5x5")).toBe(false);
    expect(re.test("openai:codex-sdk")).toBe(false);
  });
});

describe("settleControls", () => {
  const plant: Plant = {
    storyIndex: 0,
    field: "summary",
    kind: "wrong-number",
    original: "58",
    planted: "117",
    marker: "117",
  };
  const caught = [{ story: 0, criterion: 1 as const, pass: false, reason: "117 is not in A1" }];
  const plan = planControls({
    judges: ["claude-opus-5-5", "codex"],
    keys: { "claude-opus-5-5": "kc", codex: "k1" },
    lines: [line({})],
    reps: 1,
    force: false,
    fixture: "day-345",
  });
  const meta = { date: "2026-11-30T12:00:00Z", sha: "abc", results: "data/x-planted.json" };
  it("scores the fresh judges, records a line for each, and names the cached control the others relied on", () => {
    const { control, lines } = settleControls(plan, new Map([["claude-opus-5-5", [caught]]]), [plant], meta);
    expect(control["claude-opus-5-5"]).toMatchObject({ pass: true, key: "kc", source: "this run" });
    expect(control.codex).toMatchObject({ pass: true, key: "k1", source: "2026-11-18T18:01:52Z eb77b283" });
    expect(lines).toEqual([
      {
        ...meta,
        judge: "claude-opus-5-5",
        key: "kc",
        fixture: "day-345",
        reps: 1,
        caught: 1,
        total: 1,
        recall: 1,
        pass: true,
      },
    ]);
  });
  it("fails a fresh control with fewer readable planted reps than were asked for, so it is never cached as passing", () => {
    const twice = { ...plan, reps: 2 };
    const { control, lines } = settleControls(twice, new Map([["claude-opus-5-5", [caught, null]]]), [plant], meta);
    expect(control["claude-opus-5-5"]).toMatchObject({ pass: false, reps: 1 });
    expect(lines[0]).toMatchObject({ judge: "claude-opus-5-5", pass: false, reps: 1 });
  });
  it("fails and records a judge the control was due for but that has no planted reps", () => {
    const { control, lines } = settleControls(plan, new Map(), [plant], meta);
    expect(control["claude-opus-5-5"]?.pass).toBe(false);
    expect(lines[0]).toMatchObject({ judge: "claude-opus-5-5", pass: false, total: 0 });
  });
});

const tree = () => {
  const root = mkdtempSync(join(tmpdir(), "judge-files-"));
  const gate = join(root, "digest", "gate");
  const planted = join(root, "evals", "fixtures", "gate", "day-345", "planted");
  mkdirSync(join(planted, "inputs"), { recursive: true });
  mkdirSync(join(root, "digest", "dist", "gate"), { recursive: true });
  mkdirSync(join(root, "digest", "dist", "contracts"), { recursive: true });
  writeFileSync(join(gate, "..", "gate.keep"), "");
  mkdirSync(gate, { recursive: true });
  writeFileSync(join(gate, "judges.yaml"), config);
  writeFileSync(join(gate, "rubric.md"), "# rubric");
  for (const f of ["gate/judge-prompt.js", ...JUDGE_CODE.map((c) => c.replace("../dist/", ""))])
    writeFileSync(join(root, "digest", "dist", f), `// ${f}`);
  writeFileSync(join(planted, "plants.json"), "{}");
  writeFileSync(join(planted, "digest.html"), "<p>");
  writeFileSync(join(planted, "inputs", "articles_1.csv"), "id,title\nA1,x");
  return { gate, fixtures: join(root, "evals", "fixtures", "gate"), planted };
};
const keyOf = (t: ReturnType<typeof tree>) =>
  judgeKey({
    provider: claude,
    files: judgeFiles({ configPath: join(t.gate, "judges.yaml"), fixtures: t.fixtures, fixture: "day-345" }),
    versions,
    fixture: "day-345",
  });
describe("judgeFiles", () => {
  it("changes the judge's key when an article file the judge checks claims against changes", () => {
    const t = tree();
    const before = keyOf(t);
    writeFileSync(join(t.planted, "inputs", "articles_1.csv"), "id,title\nA1,y");
    expect(keyOf(t)).not.toBe(before);
  });
  it("changes the judge's key when the compiled code that builds the prompt or scores the verdict changes", () => {
    for (const code of JUDGE_CODE) {
      const t = tree();
      const before = keyOf(t);
      writeFileSync(join(t.gate, code), "// changed");
      expect(keyOf(t)).not.toBe(before);
    }
  });
  it("names every local module the judge prompt imports", () => {
    const source = readFileSync(new URL("./judge-prompt.ts", import.meta.url), "utf8");
    const local = [...source.matchAll(/from "(\.\.?\/[^"]+)"/g)].map(
      (m) =>
        `../dist/${m[1]!
          .replace(/^\.\.\//, "")
          .replace(/^\.\//, "gate/")
          .replace(/\.ts$/, ".js")}`,
    );
    expect(JUDGE_CODE).toEqual(expect.arrayContaining(local));
  });
});

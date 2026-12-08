import { describe, expect, it } from "vitest";
import { siteSbom } from "./site-sbom.ts";

const lib = (group: string | undefined, name: string, version: string) => {
  const purl = `pkg:npm/${group ? `${encodeURIComponent(group)}/` : ""}${name}@${version}`;
  return {
    type: "library" as const,
    ...(group ? { group } : {}),
    name,
    version,
    purl,
    "bom-ref": purl,
    licenses: [{ license: { id: "MIT" } }],
  };
};
const PNPM_BOM = {
  bomFormat: "CycloneDX" as const,
  specVersion: "1.7",
  components: [
    lib(undefined, "hono", "4.13.8"),
    lib("@hono", "node-server", "2.1.1"),
    lib(undefined, "pg", "8.23.0"),
    lib(undefined, "pg-types", "2.2.0"),
    lib(undefined, "pg-types", "4.0.0"),
    lib(undefined, "zod", "4.6.7"),
  ],
};
const DIRS: Record<string, { name: string; version: string }> = {
  "node_modules/.pnpm/hono@4.13.8/node_modules/hono": { name: "hono", version: "4.13.8" },
  "node_modules/.pnpm/@hono+node-server@2.1.1_hono@4.13.8/node_modules/@hono/node-server": {
    name: "@hono/node-server",
    version: "2.1.1",
  },
  "node_modules/.pnpm/pg@8.23.0/node_modules/pg": { name: "pg", version: "8.23.0" },
  "node_modules/.pnpm/pg-types@2.2.0/node_modules/pg-types": { name: "pg-types", version: "2.2.0" },
  "node_modules/.pnpm/left-pad@1.3.0/node_modules/left-pad": { name: "left-pad", version: "1.3.0" },
};
const packageOf = (dir: string) => {
  const p = DIRS[dir];
  if (!p) throw new Error(`no package.json in ${dir}`);
  return p;
};
const meta = (...inputs: string[]) => ({
  inputs: Object.fromEntries(inputs.map((i) => [i, { bytes: 1, imports: [] }])),
  outputs: {},
});
const APP = { name: "digest-site", version: "0.1.0" };

describe("site-sbom", () => {
  it("keeps pnpm's component for each package the bundle contains, at the version on disk", () => {
    const bom = siteSbom(
      PNPM_BOM,
      meta(
        "src/site/main.ts",
        "node_modules/.pnpm/hono@4.13.8/node_modules/hono/dist/index.js",
        "node_modules/.pnpm/hono@4.13.8/node_modules/hono/dist/router.js",
        "node_modules/.pnpm/@hono+node-server@2.1.1_hono@4.13.8/node_modules/@hono/node-server/dist/index.mjs",
        "node_modules/.pnpm/pg@8.23.0/node_modules/pg/lib/index.js",
        "node_modules/.pnpm/pg-types@2.2.0/node_modules/pg-types/index.js",
      ),
      packageOf,
      APP,
    );
    expect(bom).toMatchObject({ bomFormat: "CycloneDX", specVersion: "1.7", metadata: { component: APP } });
    expect(bom.components.map((c) => c.purl)).toEqual([
      "pkg:npm/%40hono/node-server@2.1.1",
      "pkg:npm/hono@4.13.8",
      "pkg:npm/pg-types@2.2.0",
      "pkg:npm/pg@8.23.0",
    ]);
    expect(bom.components[0]).toEqual(PNPM_BOM.components[1]);
  });

  it("never lists a package the bundle does not contain, though pnpm's SBOM has it", () => {
    const bom = siteSbom(
      PNPM_BOM,
      meta("node_modules/.pnpm/hono@4.13.8/node_modules/hono/dist/index.js"),
      packageOf,
      APP,
    );
    expect(bom.components.map((c) => c.name)).toEqual(["hono"]);
  });

  it("refuses a bundled package pnpm's SBOM does not list: an SBOM that drops it would read clean", () => {
    expect(() =>
      siteSbom(PNPM_BOM, meta("node_modules/.pnpm/left-pad@1.3.0/node_modules/left-pad/index.js"), packageOf, APP),
    ).toThrow(/left-pad@1\.3\.0/);
  });

  it("refuses a metafile with no packages at all: an empty SBOM audits clean", () => {
    expect(() => siteSbom(PNPM_BOM, meta("src/site/main.ts"), packageOf, APP)).toThrow(/no packages/);
  });
});

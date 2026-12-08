import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

interface Component {
  type: string;
  "bom-ref"?: string;
  group?: string;
  name: string;
  version: string;
  purl: string;
}
interface PnpmBom {
  bomFormat: "CycloneDX";
  specVersion: string;
  components: Component[];
}
interface Metafile {
  inputs: Record<string, unknown>;
}
interface Package {
  name: string;
  version: string;
}
export interface Bom {
  bomFormat: "CycloneDX";
  specVersion: string;
  version: 1;
  metadata: { component: { type: "application"; name: string; version: string } };
  components: Component[];
}

const PACKAGE_DIR = /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//;

const purlOf = ({ name, version }: Package) => {
  const slash = name.startsWith("@") ? name.indexOf("/") : -1;
  return slash > 0
    ? `pkg:npm/${encodeURIComponent(name.slice(0, slash))}/${name.slice(slash + 1)}@${version}`
    : `pkg:npm/${name}@${version}`;
};

export function siteSbom(pnpmBom: PnpmBom, meta: Metafile, packageOf: (dir: string) => Package, app: Package): Bom {
  const dirs = new Set<string>();
  for (const input of Object.keys(meta.inputs)) {
    const m = PACKAGE_DIR.exec(input);
    if (m) dirs.add(m[1]!);
  }
  if (dirs.size === 0) throw new Error("site-sbom: the metafile names no packages; refusing to write an empty SBOM");
  const byPurl = new Map(pnpmBom.components.map((c) => [c.purl, c]));
  const purls = new Set([...dirs].map((dir) => purlOf(packageOf(dir))));
  const components = [...purls].map((purl) => {
    const c = byPurl.get(purl);
    if (!c)
      throw new Error(
        `site-sbom: the bundle contains ${decodeURIComponent(purl.slice(8))}, which pnpm's SBOM does not list`,
      );
    return c;
  });
  components.sort((a, b) => (a.purl < b.purl ? -1 : 1));
  return {
    bomFormat: "CycloneDX",
    specVersion: pnpmBom.specVersion,
    version: 1,
    metadata: { component: { type: "application", name: app.name, version: app.version } },
    components,
  };
}

const PackageJson = z.object({ name: z.string().min(1), version: z.string().min(1) });

const readPackage = (dir: string): Package =>
  PackageJson.parse(JSON.parse(readFileSync(join(dir, "package.json"), "utf8")));

if (import.meta.main) {
  const [bomPath, metaPath, out] = process.argv.slice(2);
  if (!bomPath || !metaPath || !out) {
    console.error("usage: site-sbom <pnpm-sbom.cdx.json> <metafile.json> <out.cdx.json>");
    process.exit(2);
  }
  const bom = siteSbom(
    JSON.parse(readFileSync(bomPath, "utf8")) as PnpmBom,
    JSON.parse(readFileSync(metaPath, "utf8")) as Metafile,
    readPackage,
    { ...readPackage("."), name: "digest-site" },
  );
  writeFileSync(out, `${JSON.stringify(bom, null, 1)}\n`);
  console.log(`site-sbom: ${bom.components.length} packages into ${out}`);
}

import { readFileSync, writeFileSync } from "node:fs";
import { build, type PluginBuild } from "esbuild";
import { bundleWorkflowCode } from "@temporalio/worker";

const root = new URL("../", import.meta.url).pathname;
const { dependencies } = JSON.parse(readFileSync(`${root}package.json`, "utf8")) as {
  dependencies: Record<string, string>;
};
const names = Object.keys(dependencies);
const ownDependencies = {
  name: "own-dependencies",
  setup(b: PluginBuild) {
    b.onResolve({ filter: /^[^./]/ }, (args) => {
      if (args.importer.includes("/node_modules/")) return undefined;
      return names.some((n) => args.path === n || args.path.startsWith(`${n}/`)) ? { path: args.path, external: true } : undefined;
    });
  },
};

await build({
  entryPoints: { main: `${root}src/worker.ts`, "email-smoke": `${root}scripts/email-smoke.ts` },
  outdir: `${root}bundle/dist/worker`,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node26",
  external: ["pg-native"],
  plugins: [ownDependencies],
  banner: { js: "import{createRequire}from'node:module';const require=createRequire(import.meta.url);" },
  logLevel: "warning",
});

const { code } = await bundleWorkflowCode({ workflowsPath: `${root}src/workflow/digest.workflow.ts` });
writeFileSync(`${root}bundle/dist/worker/workflow-bundle.js`, code);

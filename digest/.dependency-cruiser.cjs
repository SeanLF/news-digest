const TEST = "\\.test\\.ts$";

module.exports = {
  forbidden: [
    {
      name: "contracts-are-pure",
      severity: "error",
      from: { path: "^src/contracts/", pathNot: TEST },
      to: { pathNot: ["^src/contracts/", "^node_modules/zod/"] },
    },
    {
      name: "workflow-imports-only-what-temporal-may-replay",
      severity: "error",
      from: { path: "^src/workflow/", pathNot: [TEST, "^src/workflow/deploy-variant\\.ts$", "\\.test-workflow\\.ts$"] },
      to: {
        pathNot: [
          "^src/workflow/",
          "^src/store/artifacts\\.ts$",
          "^src/activities/index\\.ts$",
          "^src/ops/(alerts|cutover-hold)\\.ts$",
          "^node_modules/@temporalio/(workflow|common)/",
        ],
      },
    },
    {
      name: "nothing-in-production-imports-cli-or-gate",
      severity: "error",
      from: { path: "^src/", pathNot: ["^src/(cli|gate)/", TEST] },
      to: { path: "^src/(cli|gate)/", pathNot: "^src/gate/grounding(-inputs)?\\.ts$" },
    },
    {
      name: "model-input-render-is-pure",
      severity: "error",
      from: { path: "^src/render/model/", pathNot: TEST },
      to: { pathNot: ["^src/render/model/", "^src/contracts/", "^src/prepare/text\\.ts$", "^node_modules/zod/", "^(node_modules/)?csv-stringify/"] },
    },
    {
      name: "cli-and-devmail-do-not-reach-react",
      severity: "error",
      from: { path: ["^src/cli/(deploy-guard|set-current|pollers|schedule|migrate|start)\\.ts$", "^src/devmail/"], pathNot: TEST },
      to: { path: "^(node_modules/)?(react|react-dom|react-email)(/|$)", reachable: true },
    },
    {
      name: "site-does-not-import-activities",
      severity: "error",
      from: { path: "^src/site/" },
      to: { path: "^src/activities/" },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    preserveSymlinks: true,
    tsConfig: { fileName: "tsconfig.json" },
    tsPreCompilationDeps: true,
    exclude: { path: "^src/.*/fixtures/" },
  },
};

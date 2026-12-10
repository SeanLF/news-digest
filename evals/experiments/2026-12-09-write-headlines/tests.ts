import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { findDataDir, listRuns } from "./paths.ts";

export default function tests() {
  const dir = findDataDir(dirname(fileURLToPath(import.meta.url)));
  return listRuns(dir).flatMap((run) =>
    run.stories.map((story) => ({
      description: `run ${run.run} ${story.key}`,
      vars: { run: run.run, key: story.key },
    })),
  );
}

// node --import ./deps.ts: packages come from the main checkout's node_modules, because a worktree has none.
import { execFileSync } from "node:child_process";
import { registerHooks } from "node:module";
import { dirname } from "node:path";

const git = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: import.meta.dirname, encoding: "utf8" }).trim();
const main = `file://${dirname(git)}/digest/`;
registerHooks({
  resolve(name, context, next) {
    try {
      return next(name, context);
    } catch (e) {
      const at = name.lastIndexOf("/digest/node_modules/");
      if (at >= 0) return next(main + name.slice(at + "/digest/".length), context);
      if (/^[./]|^file:/.test(name)) throw e;
      return next(name, { ...context, parentURL: `${main}package.json` });
    }
  },
});

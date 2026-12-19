import { checkCode } from "./code-rules.js";
import { lintCode } from "./lint-code.js";
import { runSourceCheck } from "./run-source-check.js";
import { readSources, sourceDirectories } from "./source-check.js";

const root = process.cwd();
const directories = sourceDirectories(root);
const linted = Map.groupBy(
  lintCode({ root, config: "scripts/code-lint.biome.json", directories }),
  (violation) => violation.file,
);
process.exitCode = runSourceCheck({
  name: "code",
  root,
  sources: readSources(root, directories),
  check: (source) => [...checkCode(source), ...(linted.get(source.file) ?? [])],
  update: process.argv.includes("--update"),
});

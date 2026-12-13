import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { isTest, type Violation } from "./source-check.js";

const functionRule = "lint/complexity/noExcessiveLinesPerFunction";
const literalRule = "lint/style/noJsxLiterals";
const reportSchema = z.object({
  diagnostics: z.array(
    z.object({
      category: z.string(),
      message: z.string(),
      location: z.object({ path: z.string(), start: z.object({ line: z.number() }) }),
    }),
  ),
});
type Diagnostic = z.infer<typeof reportSchema>["diagnostics"][number];

function toViolation({ category, message, location }: Diagnostic): Violation[] {
  const file = location.path.replaceAll("\\", "/");
  const at = { file, line: location.start.line, message };
  if (category === "parse") throw new Error(`Code lint could not parse ${file}: ${message}`);
  if (isTest(file) || file.endsWith("/generated.ts")) return [];
  if (category === functionRule) {
    const length = /\((\d+)\)\. Maximum allowed is (\d+)/.exec(message);
    if (!length) throw new Error(`Unreadable function length diagnostic: ${message}`);
    // Counting excess lines means a function already over the limit cannot grow.
    return [{ ...at, rule: "function-size", count: Number(length[1]) - Number(length[2]) }];
  }
  if (category === literalRule && file.startsWith("apps/web/src/")) {
    return [{ ...at, rule: "jsx-literal" }];
  }
  return [];
}

export function parseLintReport(report: string): Violation[] {
  return reportSchema.parse(JSON.parse(report)).diagnostics.flatMap(toViolation);
}

/** Runs the two AST rules through Biome. `config` and `directories` are relative to `root`. */
export function lintCode(options: {
  root: string;
  config: string;
  directories: readonly string[];
}): Violation[] {
  const { root, config, directories } = options;
  const run = spawnSync(
    "pnpm",
    [
      "exec",
      "biome",
      "lint",
      `--config-path=${config}`,
      "--reporter=json",
      "--max-diagnostics=none",
      ...directories.filter((directory) => existsSync(join(root, directory))),
    ],
    { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  if (run.error) throw run.error;
  return parseLintReport(run.stdout);
}

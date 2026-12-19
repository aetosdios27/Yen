import { describe, expect, it } from "vitest";
import { checkCode } from "./code-rules.js";
import { lintCode, parseLintReport } from "./lint-code.js";

const webFile = "apps/web/src/components/example.tsx";
const rules = (text: string, file = webFile) => checkCode({ file, text }).map((item) => item.rule);
const lines = (count: number) => Array.from({ length: count }, () => "const a = 1;").join("\n");

describe("code rules", () => {
  it("counts excess lines so an oversized file cannot grow", () => {
    expect(checkCode({ file: webFile, text: lines(202) })).toMatchObject([
      { rule: "file-size", line: 201, count: 2 },
    ]);
    expect(rules(lines(202), "apps/web/src/example.ts")).toEqual([]);
    expect(rules(lines(301), "packages/shared/src/example.ts")).toEqual(["file-size"]);
    expect(rules(lines(400), "apps/web/src/example.test.tsx")).toEqual([]);
  });

  it("does not size generated files or message catalogues, or police type tests", () => {
    expect(rules(lines(400), "packages/api-client/src/generated.ts")).toEqual([]);
    expect(rules(lines(400), "apps/web/src/i18n/messages/en.ts")).toEqual([]);
    expect(rules("// @ts-expect-error\nconst a = 1;", "apps/web/src/money.test-d.tsx")).toEqual([]);
  });

  it("allows default exports only in Next entry files", () => {
    expect(rules("export default function Example() {}")).toEqual(["default-export"]);
    expect(rules("export { Example as default };")).toEqual(["default-export"]);
    expect(rules("export default function Page() {}", "apps/web/src/app/a/page.tsx")).toEqual([]);
  });

  it("rejects app barrels but not package entry points", () => {
    const barrel = 'export { Example } from "./example";';
    expect(rules(barrel, "apps/web/src/index.ts")).toEqual(["barrel-index"]);
    expect(rules(barrel, "packages/shared/src/index.ts")).toEqual([]);
  });

  it("requires an issue on TODO and rejects type suppressions", () => {
    expect(rules("// TODO fix this")).toEqual(["untracked-todo"]);
    expect(rules("// TODO YEN-99 fix this")).toEqual([]);
    expect(rules("// @ts-ignore\nconst a = 1;")).toEqual(["ts-suppression"]);
  });

  it("rejects handwritten web fetches outside the API client", () => {
    expect(rules('fetch("/v1/funds")')).toEqual(["api-fetch"]);
    expect(rules("fetch(url)", "apps/web/src/lib/api-client.ts")).toEqual([]);
  });

  it.each([
    "useEffect(() => { fetchFund(id).then(setFund); }, [id]);",
    'useEffect(() => { getApiClient().GET("/v1/me"); }, []);',
    "const load = useCallback(() => fetchFund(id), [id]);\nuseEffect(() => { load(); }, [load]);",
  ])("rejects data fetching in an effect: %s", (text) => {
    expect(rules(text)).toContain("effect-fetch");
  });

  it("accepts an effect that does not fetch", () => {
    expect(rules('useEffect(() => { window.addEventListener("online", on); }, []);')).toEqual([]);
  });
});

describe("lint-backed rules", () => {
  const report = (category: string, path: string, message = "") =>
    JSON.stringify({
      diagnostics: [{ category, message, location: { path, start: { line: 3 } } }],
    });

  it("counts excess function lines and ignores tests", () => {
    const category = "lint/complexity/noExcessiveLinesPerFunction";
    const message = "This function has too many lines (75). Maximum allowed is 60.";
    expect(parseLintReport(report(category, webFile, message))).toMatchObject([
      { rule: "function-size", line: 3, count: 15 },
    ]);
    expect(parseLintReport(report(category, "apps/web/src/a.test.tsx", message))).toEqual([]);
  });

  it("fails loudly when a source cannot be parsed", () => {
    expect(() => parseLintReport(report("parse", webFile))).toThrow("could not parse");
  });

  it("finds a hardcoded string by running Biome on this repository", () => {
    const violations = lintCode({
      root: process.cwd(),
      config: "scripts/code-lint.biome.json",
      directories: ["apps/web/src"],
    });
    expect(violations.some((item) => item.rule === "jsx-literal")).toBe(true);
    expect(violations.some((item) => item.rule === "function-size")).toBe(true);
  });
});

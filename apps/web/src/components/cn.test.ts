import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { cn } from "./cn";

describe("cn", () => {
  it("keeps a type-scale size next to a text colour", () => {
    expect(cn("text-heading text-ink")).toBe("text-heading text-ink");
    expect(cn("text-caption", "text-ink-muted", "lg:text-body")).toBe(
      "text-caption text-ink-muted lg:text-body",
    );
  });

  it("still lets a later size or colour win over an earlier one", () => {
    expect(cn("text-caption text-ink", "text-title")).toBe("text-ink text-title");
    expect(cn("text-body text-ink", "text-danger")).toBe("text-body text-danger");
  });

  it("knows every type-scale token the theme defines", () => {
    const css = readFileSync(path.resolve(import.meta.dirname, "../styles/tokens.css"), "utf8");
    const tokens = [...css.matchAll(/^\s*--text-([a-z]+):/gm)].map((match) => match[1]);
    for (const token of new Set(tokens)) {
      expect(cn(`text-${token} text-ink`)).toBe(`text-${token} text-ink`);
    }
  });
});

import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/** The type-scale tokens from styles/tokens.css. tailwind-merge must know they set font size. */
const TYPE_SCALE = [
  "caption",
  "small",
  "body",
  "lead",
  "title",
  "heading",
  "figure",
  "display",
  "hero",
];

// Without this, twMerge reads `text-heading` as a colour and drops it when a colour such as
// `text-ink` follows, so the element silently falls back to the inherited size.
const merge = extendTailwindMerge({
  extend: { classGroups: { "font-size": [{ text: TYPE_SCALE }] } },
});

export function cn(...classes: ClassValue[]): string {
  return merge(clsx(classes));
}

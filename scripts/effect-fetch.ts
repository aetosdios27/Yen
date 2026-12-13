import type { Source, Violation } from "./source-check.js";

const directFetch = /\bfetch(?:[A-Z]\w*)?\s*\(|\bgetApiClient\s*\(|\.(?:GET|POST)\s*\(/;

/** Text of the call that opens at `open`, up to its matching parenthesis. */
function callBody(text: string, open: number): string {
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    if (text[index] === "(") depth += 1;
    if (text[index] === ")") depth -= 1;
    if (depth === 0) return text.slice(open, index + 1);
  }
  return text.slice(open);
}

/** Names of `useCallback` functions that fetch, so an effect cannot hide a request behind one. */
function fetchingCallbacks(text: string): string[] {
  return [...text.matchAll(/\bconst\s+(\w+)\s*=\s*useCallback\s*\(/g)].flatMap((match) => {
    const body = callBody(text, match.index + match[0].length - 1);
    return match[1] && directFetch.test(body) ? [match[1]] : [];
  });
}

export function findEffectFetches(source: Source): Violation[] {
  const callbacks = fetchingCallbacks(source.text);
  return [...source.text.matchAll(/\buseEffect\s*\(/g)].flatMap((match) => {
    const body = callBody(source.text, match.index + match[0].length - 1);
    const fetches =
      directFetch.test(body) ||
      callbacks.some((name) => new RegExp(`\\b${name}\\s*\\(`).test(body));
    if (!fetches) return [];
    return [
      {
        file: source.file,
        line: source.text.slice(0, match.index).split("\n").length,
        rule: "effect-fetch",
        message: "Fetch on the server, or through a data hook, not inside useEffect.",
      },
    ];
  });
}

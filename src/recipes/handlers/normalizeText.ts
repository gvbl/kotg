/**
 * Recipe handler: text normalization.
 *
 * Accepts { input: string } and returns cleaned text:
 *   - Leading/trailing whitespace trimmed
 *   - \r\n and \r normalized to \n
 *   - Consecutive blank lines collapsed to a single blank line
 *   - Trailing newline ensured
 *
 * Deterministic, no side effects, no network access.
 */

import type { RecipeHandler } from "../../types.js";

export const normalizeText: RecipeHandler = (args) => {
  const input = args.input;
  if (typeof input !== "string") {
    throw new Error('normalizeText handler requires an "input" string parameter.');
  }

  const normalized = input
    .replace(/\r\n/g, "\n")       // Windows newlines → Unix
    .replace(/\r/g, "\n")         // Old Mac newlines → Unix
    .trim()                        // Strip leading/trailing whitespace
    .replace(/\n{3,}/g, "\n\n")   // Collapse 3+ newlines to 2
    + "\n";                        // Ensure trailing newline

  return {
    result: {
      text: normalized,
      originalLength: input.length,
      normalizedLength: normalized.length,
    },
  };
};

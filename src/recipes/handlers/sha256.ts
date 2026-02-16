/**
 * Recipe handler: SHA-256 hash.
 *
 * Accepts { input: string } and returns the hex-encoded SHA-256 digest.
 * Deterministic, no side effects, no network access.
 */

import { createHash } from "node:crypto";
import type { RecipeHandler } from "../../types.js";

export const sha256: RecipeHandler = (args) => {
  const input = args.input;
  if (typeof input !== "string") {
    throw new Error('sha256 handler requires an "input" string parameter.');
  }
  const hash = createHash("sha256").update(input, "utf-8").digest("hex");
  return { result: { hash, algorithm: "sha256" } };
};

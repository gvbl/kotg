/**
 * Policy loader — reads and validates policy.yaml into typed PolicyConfig.
 *
 * Validation is intentionally strict: unknown keys or malformed rules cause
 * a hard error rather than being silently ignored. This is a safety layer;
 * silent mis-configuration is the enemy.
 */

import { readFileSync } from "node:fs";
import yaml from "js-yaml";
import type { PolicyConfig, PolicyRule } from "../types.js";

const VALID_ACTIONS = new Set(["allow", "deny"]);

function validateRule(rule: unknown, index: number): PolicyRule {
  if (typeof rule !== "object" || rule === null) {
    throw new Error(`Rule at index ${index} is not an object.`);
  }

  const r = rule as Record<string, unknown>;

  if (typeof r.id !== "string" || r.id.length === 0) {
    throw new Error(`Rule at index ${index} is missing a valid "id" string.`);
  }
  if (!VALID_ACTIONS.has(r.action as string)) {
    throw new Error(`Rule "${r.id}" has invalid action "${r.action}". Must be "allow" or "deny".`);
  }
  if (typeof r.tool !== "string" || r.tool.length === 0) {
    throw new Error(`Rule "${r.id}" is missing a valid "tool" glob pattern.`);
  }

  // Validate param constraints if present
  if (r.params !== undefined) {
    if (typeof r.params !== "object" || r.params === null) {
      throw new Error(`Rule "${r.id}" has invalid "params" — must be an object.`);
    }
    for (const [key, constraint] of Object.entries(r.params as Record<string, unknown>)) {
      if (typeof constraint !== "object" || constraint === null) {
        throw new Error(`Rule "${r.id}", param "${key}": constraint must be an object.`);
      }
      const c = constraint as Record<string, unknown>;
      const validKeys = new Set(["equals", "prefix", "oneOf"]);
      for (const k of Object.keys(c)) {
        if (!validKeys.has(k)) {
          throw new Error(`Rule "${r.id}", param "${key}": unknown constraint key "${k}".`);
        }
      }
      if (c.oneOf !== undefined && !Array.isArray(c.oneOf)) {
        throw new Error(`Rule "${r.id}", param "${key}": "oneOf" must be an array.`);
      }
      if (c.prefix !== undefined && typeof c.prefix !== "string") {
        throw new Error(`Rule "${r.id}", param "${key}": "prefix" must be a string.`);
      }
    }
  }

  return {
    id: r.id as string,
    action: r.action as "allow" | "deny",
    tool: r.tool as string,
    params: r.params as PolicyRule["params"],
    reason: typeof r.reason === "string" ? r.reason : undefined,
  };
}

export function loadPolicy(path: string): PolicyConfig {
  const raw = readFileSync(path, "utf-8");
  const doc = yaml.load(raw) as Record<string, unknown>;

  if (!doc || typeof doc !== "object") {
    throw new Error("Policy file is empty or not a valid YAML object.");
  }

  if (!Array.isArray(doc.rules)) {
    throw new Error('Policy file must contain a top-level "rules" array.');
  }

  const rules = doc.rules.map((r: unknown, i: number) => validateRule(r, i));
  return { rules };
}

/**
 * Validate policy file without loading it into the runtime.
 * Returns an array of error messages (empty = valid).
 */
export function validatePolicy(path: string): string[] {
  try {
    loadPolicy(path);
    return [];
  } catch (err) {
    return [(err as Error).message];
  }
}

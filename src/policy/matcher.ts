/**
 * Policy matcher — evaluates a tool call against loaded policy rules.
 *
 * Precedence logic:
 * 1. Rules are scored by specificity (glob pattern length as a rough proxy;
 *    exact matches beat prefix globs beat "*").
 * 2. Among rules at the same specificity, deny beats allow.
 * 3. The first matching rule at the highest specificity wins.
 *
 * This is deliberately simple. A production system might use a trie or
 * weighted rule graph, but for an MVP the O(n) scan over a small rule set
 * is clear and correct.
 */

import { minimatch } from "minimatch";
import type { PolicyConfig, PolicyResult, ParamConstraint } from "../types.js";

/**
 * Compute a rough specificity score for a glob pattern.
 * Higher = more specific.
 *  - Exact match (no glob chars): length * 10
 *  - Glob with fixed prefix:      fixed-prefix length * 5
 *  - Bare "*":                    0
 */
function specificity(pattern: string): number {
  if (pattern === "*") return 0;
  if (!pattern.includes("*") && !pattern.includes("?")) {
    return pattern.length * 10;
  }
  // Use the portion before the first glob character as the fixed prefix.
  const firstGlob = Math.min(
    pattern.includes("*") ? pattern.indexOf("*") : Infinity,
    pattern.includes("?") ? pattern.indexOf("?") : Infinity,
  );
  return firstGlob * 5;
}

/**
 * Check whether the provided arguments satisfy a rule's parameter constraints.
 */
function paramsMatch(
  constraints: Record<string, ParamConstraint>,
  args: Record<string, unknown>,
): boolean {
  for (const [paramName, constraint] of Object.entries(constraints)) {
    const value = args[paramName];

    if (constraint.equals !== undefined) {
      if (value !== constraint.equals) return false;
    }

    if (constraint.prefix !== undefined) {
      if (typeof value !== "string" || !value.startsWith(constraint.prefix)) return false;
    }

    if (constraint.oneOf !== undefined) {
      if (!constraint.oneOf.includes(value)) return false;
    }
  }
  return true;
}

export function evaluatePolicy(
  config: PolicyConfig,
  toolName: string,
  args: Record<string, unknown>,
): PolicyResult {
  // Build list of matching rules with their specificity scores.
  const matches: Array<{ ruleId: string; action: "allow" | "deny"; score: number; reason?: string }> = [];

  for (const rule of config.rules) {
    if (!minimatch(toolName, rule.tool)) continue;

    // If the rule has param constraints, check them. If they don't match,
    // skip this rule entirely — it doesn't apply to this call.
    if (rule.params && Object.keys(rule.params).length > 0) {
      if (!paramsMatch(rule.params, args)) continue;
    }

    matches.push({
      ruleId: rule.id,
      action: rule.action,
      score: specificity(rule.tool),
      reason: rule.reason,
    });
  }

  if (matches.length === 0) {
    // No rules matched at all — default deny (safe by default).
    return {
      allowed: false,
      ruleId: "implicit-default-deny",
      reason: "No policy rules matched this tool call.",
    };
  }

  // Sort: highest specificity first. Within same specificity, deny before allow.
  matches.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    // deny (0) sorts before allow (1)
    return (a.action === "deny" ? 0 : 1) - (b.action === "deny" ? 0 : 1);
  });

  const winner = matches[0];
  return {
    allowed: winner.action === "allow",
    ruleId: winner.ruleId,
    reason: winner.reason,
  };
}

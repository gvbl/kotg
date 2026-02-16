/**
 * Core type definitions for KOTG.
 *
 * These types define the wire format for JSON-RPC requests flowing through
 * the gateway, the policy rule schema, recipe definitions, and audit records.
 * They are intentionally kept simple — no class hierarchies, no generics soup.
 */

// ── JSON-RPC request/response (MCP-style subset) ─────────────────────

export interface RpcRequest {
  id: string;
  method: string;
  params: {
    name: string;
    arguments: Record<string, unknown>;
  };
}

export interface RpcResponse {
  id: string;
  result?: unknown;
  error?: RpcError;
}

export interface RpcError {
  code: string;
  message: string;
  ruleId?: string;
}

// ── Policy ───────────────────────────────────────────────────────────

export type PolicyAction = "allow" | "deny";

/**
 * Parameter constraints that can be attached to an allow rule.
 * Each key is a param name; the value describes the constraint.
 */
export interface ParamConstraint {
  /** Exact value match. */
  equals?: unknown;
  /** The param value must start with this prefix (strings only). */
  prefix?: string;
  /** The param value must be one of these values. */
  oneOf?: unknown[];
}

export interface PolicyRule {
  id: string;
  action: PolicyAction;
  /** Glob pattern matched against the tool name. */
  tool: string;
  /** Optional parameter constraints (only meaningful for allow rules). */
  params?: Record<string, ParamConstraint>;
  /** Human-readable reason shown when a deny rule fires. */
  reason?: string;
}

export interface PolicyConfig {
  rules: PolicyRule[];
}

export interface PolicyResult {
  allowed: boolean;
  ruleId: string;
  reason?: string;
}

// ── Recipes ──────────────────────────────────────────────────────────

export interface RecipeDefinition {
  name: string;
  handler: string;
  description?: string;
}

export interface RecipesConfig {
  recipes: RecipeDefinition[];
}

export type RecipeHandler = (
  args: Record<string, unknown>,
) => RecipeHandlerResult | Promise<RecipeHandlerResult>;

export interface RecipeHandlerResult {
  result: unknown;
}

// ── Audit ────────────────────────────────────────────────────────────

export type RoutedTo = "recipe" | "upstream" | "denied";

export interface AuditRecord {
  timestamp: string;
  requestId: string;
  toolName: string;
  allowed: boolean;
  ruleId?: string;
  routedTo: RoutedTo;
  durationMs: number;
  upstreamUrl?: string;
  /** SHA-256 of the JSON-serialized params — useful for correlation without
   *  logging potentially sensitive parameter values. */
  paramsHash: string;
  error?: string;
}

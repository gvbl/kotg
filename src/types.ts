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
  /** Full params stored for condensation analysis (analyze → propose → promote).
   *  Only present for records written after the condensation feature was added.
   *  Kept local-only — never leaves the machine. */
  params?: Record<string, unknown>;
  error?: string;
}

// ── Condensation (analyze → propose → promote) ─────────────────────

export interface Cluster {
  /** Stable identifier for this cluster, e.g. "c0", "c1". */
  clusterId: string;
  /** The MCP tool name shared by all records in this cluster. */
  toolName: string;
  /** Total number of audit records in this cluster. */
  count: number;
  /** ISO timestamp of the most recent record. */
  lastSeen: string;
  /** 0 = all raw args identical; approaching 1 = highly varied raw args.
   *  Measures how much the un-normalized args differ within this cluster. */
  varianceScore: number;
  /** True if count >= threshold AND varianceScore <= threshold. */
  candidate: boolean;
  /** The normalized args fingerprint shared by records in this cluster. */
  fingerprint: string;
  /** Representative normalized args for proposal generation. */
  normalizedArgs: Record<string, unknown>;
  /** Up to 5 sample raw args for fixture generation. */
  sampleArgs: Record<string, unknown>[];
}

export interface GeneratedRecipeEntry {
  name: string;
  handler: string;
  description: string;
  slug: string;
  enabled: boolean;
  clusterId: string;
  generatedAt: string;
}

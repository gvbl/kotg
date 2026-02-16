/**
 * Gateway HTTP server — the core of KOTG.
 *
 * Listens on a single POST /rpc endpoint. For each incoming request:
 *   1. Parse and validate the JSON-RPC envelope.
 *   2. Evaluate the tool call against policy rules.
 *   3. If denied → return structured error, audit, done.
 *   4. If tool matches a recipe → execute locally, audit, done.
 *   5. Otherwise → proxy to upstream, audit, done.
 *
 * Uses Fastify for minimal overhead and built-in JSON parsing.
 */

import Fastify from "fastify";
import type { PolicyConfig, RpcRequest, RpcResponse } from "../types.js";
import { evaluatePolicy } from "../policy/matcher.js";
import { RecipeRegistry } from "../recipes/registry.js";
import { AuditWriter } from "../audit/writer.js";
import { proxyToUpstream } from "./proxy.js";

export interface GatewayOptions {
  port: number;
  host: string;
  policyConfig: PolicyConfig;
  recipeRegistry: RecipeRegistry;
  auditWriter: AuditWriter;
  upstreamUrl: string;
}

let requestCounter = 0;
function nextRequestId(): string {
  return `req_${Date.now()}_${++requestCounter}`;
}

function isValidRpcRequest(body: unknown): body is RpcRequest {
  if (typeof body !== "object" || body === null) return false;
  const b = body as Record<string, unknown>;
  if (typeof b.id !== "string") return false;
  if (typeof b.method !== "string") return false;
  if (typeof b.params !== "object" || b.params === null) return false;
  const p = b.params as Record<string, unknown>;
  if (typeof p.name !== "string") return false;
  if (typeof p.arguments !== "object" || p.arguments === null) return false;
  return true;
}

export async function createGateway(opts: GatewayOptions) {
  const { policyConfig, recipeRegistry, auditWriter, upstreamUrl } = opts;

  const app = Fastify({ logger: false });

  // Health check
  app.get("/health", async () => ({ status: "ok" }));

  // Main RPC endpoint
  app.post("/rpc", async (request, reply) => {
    const startTime = Date.now();
    const requestId = nextRequestId();

    // ── Step 1: Validate envelope ──────────────────────────────────
    const body = request.body;
    if (!isValidRpcRequest(body)) {
      reply.code(400);
      return {
        id: "unknown",
        error: {
          code: "INVALID_REQUEST",
          message: "Request must include id (string), method (string), and params.name + params.arguments.",
        },
      };
    }

    const rpc = body;
    const toolName = rpc.params.name;
    const args = rpc.params.arguments as Record<string, unknown>;

    // ── Step 2: Evaluate policy ────────────────────────────────────
    const policyResult = evaluatePolicy(policyConfig, toolName, args);

    if (!policyResult.allowed) {
      const response: RpcResponse = {
        id: rpc.id,
        error: {
          code: "POLICY_DENIED",
          ruleId: policyResult.ruleId,
          message: policyResult.reason || `Tool "${toolName}" denied by policy.`,
        },
      };

      auditWriter.log({
        requestId,
        toolName,
        allowed: false,
        ruleId: policyResult.ruleId,
        routedTo: "denied",
        durationMs: Date.now() - startTime,
        params: args,
      });

      reply.code(403);
      return response;
    }

    // ── Step 3: Check for recipe match ─────────────────────────────
    if (recipeRegistry.has(toolName)) {
      try {
        const result = await recipeRegistry.execute(toolName, args);
        auditWriter.log({
          requestId,
          toolName,
          allowed: true,
          ruleId: policyResult.ruleId,
          routedTo: "recipe",
          durationMs: Date.now() - startTime,
          params: args,
        });
        return { id: rpc.id, result: result.result };
      } catch (err) {
        auditWriter.log({
          requestId,
          toolName,
          allowed: true,
          ruleId: policyResult.ruleId,
          routedTo: "recipe",
          durationMs: Date.now() - startTime,
          params: args,
          error: (err as Error).message,
        });
        reply.code(500);
        return {
          id: rpc.id,
          error: {
            code: "RECIPE_ERROR",
            message: (err as Error).message,
          },
        };
      }
    }

    // ── Step 4: Proxy to upstream ──────────────────────────────────
    const proxyResult = await proxyToUpstream(rpc, upstreamUrl);

    auditWriter.log({
      requestId,
      toolName,
      allowed: true,
      ruleId: policyResult.ruleId,
      routedTo: "upstream",
      durationMs: Date.now() - startTime,
      upstreamUrl,
      params: args,
      error: proxyResult.error?.message,
    });

    if (proxyResult.error) {
      reply.code(502);
    }

    return proxyResult;
  });

  await app.listen({ port: opts.port, host: opts.host });
  return app;
}

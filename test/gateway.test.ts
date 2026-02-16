/**
 * Integration tests for the gateway HTTP server.
 *
 * These tests start a real gateway and mock upstream, send HTTP requests,
 * and verify the full request lifecycle including policy, recipes, proxy,
 * and audit logging.
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { unlinkSync, existsSync } from "node:fs";
import { loadPolicy } from "../src/policy/loader.js";
import { loadRecipes } from "../src/recipes/loader.js";
import { RecipeRegistry } from "../src/recipes/registry.js";
import { AuditWriter } from "../src/audit/writer.js";
import { readAuditLog } from "../src/audit/reader.js";
import { createGateway } from "../src/gateway/server.js";
import type { FastifyInstance } from "fastify";

const __dirname = dirname(fileURLToPath(import.meta.url));
const POLICY_PATH = resolve(__dirname, "../config/policy.yaml");
const RECIPES_PATH = resolve(__dirname, "../config/recipes.yaml");
const TEST_AUDIT_PATH = resolve(__dirname, "../data/test-audit.jsonl");

const GATEWAY_PORT = 18787;
const MOCK_PORT = 19999;

let gateway: FastifyInstance;
let mockServer: Server;

function sendRpc(toolName: string, args: Record<string, unknown>): Promise<Response> {
  return fetch(`http://127.0.0.1:${GATEWAY_PORT}/rpc`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      id: "test-" + Date.now(),
      method: "tools.call",
      params: { name: toolName, arguments: args },
    }),
  });
}

describe("gateway integration", () => {
  before(async () => {
    // Clean test audit log
    if (existsSync(TEST_AUDIT_PATH)) unlinkSync(TEST_AUDIT_PATH);

    // Start mock upstream
    mockServer = await new Promise<Server>((resolvePromise) => {
      const server = createServer((req, res) => {
        let body = "";
        req.on("data", (chunk) => { body += chunk; });
        req.on("end", () => {
          const rpc = JSON.parse(body);
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({
            id: rpc.id,
            result: { _mock: true, tool: rpc.params?.name },
          }));
        });
      });
      server.listen(MOCK_PORT, "127.0.0.1", () => resolvePromise(server));
    });

    // Start gateway
    const policyConfig = loadPolicy(POLICY_PATH);
    const recipesConfig = loadRecipes(RECIPES_PATH);
    const recipeRegistry = new RecipeRegistry(recipesConfig);
    const auditWriter = new AuditWriter(TEST_AUDIT_PATH);

    gateway = await createGateway({
      port: GATEWAY_PORT,
      host: "127.0.0.1",
      policyConfig,
      recipeRegistry,
      auditWriter,
      upstreamUrl: `http://127.0.0.1:${MOCK_PORT}/rpc`,
    });
  });

  after(async () => {
    await gateway.close();
    mockServer.close();
    // Clean up test audit log
    if (existsSync(TEST_AUDIT_PATH)) unlinkSync(TEST_AUDIT_PATH);
  });

  it("health check returns ok", async () => {
    const res = await fetch(`http://127.0.0.1:${GATEWAY_PORT}/health`);
    const body = await res.json() as { status: string };
    assert.equal(body.status, "ok");
  });

  it("denies blocked tools with POLICY_DENIED", async () => {
    const res = await sendRpc("filesystem.write", { path: "/tmp/bad" });
    assert.equal(res.status, 403);
    const body = await res.json() as { error: { code: string; ruleId: string } };
    assert.equal(body.error.code, "POLICY_DENIED");
    assert.equal(body.error.ruleId, "deny-filesystem-write");
  });

  it("denies shell tools", async () => {
    const res = await sendRpc("shell.exec", { command: "ls" });
    assert.equal(res.status, 403);
    const body = await res.json() as { error: { code: string; ruleId: string } };
    assert.equal(body.error.code, "POLICY_DENIED");
    assert.equal(body.error.ruleId, "deny-shell");
  });

  it("executes recipe for util.sha256", async () => {
    const res = await sendRpc("util.sha256", { input: "hello" });
    assert.equal(res.status, 200);
    const body = await res.json() as { result: { hash: string; algorithm: string } };
    assert.equal(body.result.algorithm, "sha256");
    assert.equal(typeof body.result.hash, "string");
  });

  it("executes recipe for util.normalizeText", async () => {
    const res = await sendRpc("util.normalizeText", { input: "  hello  " });
    assert.equal(res.status, 200);
    const body = await res.json() as { result: { text: string } };
    assert.equal(body.result.text, "hello\n");
  });

  it("proxies allowed tools to upstream", async () => {
    const res = await sendRpc("search.web", { q: "test" });
    assert.equal(res.status, 200);
    const body = await res.json() as { result: { _mock: boolean; tool: string } };
    assert.equal(body.result._mock, true);
    assert.equal(body.result.tool, "search.web");
  });

  it("rejects malformed requests with 400", async () => {
    const res = await fetch(`http://127.0.0.1:${GATEWAY_PORT}/rpc`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ bad: "request" }),
    });
    assert.equal(res.status, 400);
    const body = await res.json() as { error: { code: string } };
    assert.equal(body.error.code, "INVALID_REQUEST");
  });

  it("writes audit records for all requests", async () => {
    // We've made several requests above. Check that audit records exist.
    const records = readAuditLog(TEST_AUDIT_PATH);
    assert.ok(records.length >= 4, `Expected at least 4 audit records, got ${records.length}`);

    // Check that we have different routing types
    const routes = new Set(records.map((r) => r.routedTo));
    assert.ok(routes.has("denied"), "Should have denied records");
    assert.ok(routes.has("recipe"), "Should have recipe records");
    assert.ok(routes.has("upstream"), "Should have upstream records");
  });
});

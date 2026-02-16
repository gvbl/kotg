#!/usr/bin/env node

/**
 * KOTG CLI entry point.
 *
 * Commands:
 *   kotg start              — Start the gateway server
 *   kotg validate-policy    — Check policy.yaml for errors
 *   kotg tail [--n N]       — Show last N audit log entries
 *   kotg demo               — Run the full demo (mock upstream + gateway + test calls)
 *   kotg analyze            — Cluster repeated tool calls from the audit log
 *   kotg propose <id>       — Generate a recipe skeleton from a cluster
 *   kotg promote <slug>     — Validate and enable a generated recipe
 *
 * All paths are resolved relative to the project root (one level up from src/).
 */

import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { loadPolicy, validatePolicy } from "./policy/loader.js";
import { loadRecipes, loadAllRecipes } from "./recipes/loader.js";
import { RecipeRegistry } from "./recipes/registry.js";
import { loadGeneratedHandlers } from "./recipes/generated-loader.js";
import { AuditWriter } from "./audit/writer.js";
import { readAuditLog, tailAuditLog, formatAuditRecord } from "./audit/reader.js";
import { createGateway } from "./gateway/server.js";
import { clusterAuditRecords } from "./analyze/cluster.js";
import { formatClusters } from "./analyze/formatter.js";
import { proposeFromCluster } from "./propose/generator.js";
import { promoteRecipe } from "./promote/promoter.js";

// ── Path resolution ────────────────────────────────────────────────

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const POLICY_PATH = resolve(ROOT, "config/policy.yaml");
const RECIPES_PATH = resolve(ROOT, "config/recipes.yaml");
const GENERATED_RECIPES_PATH = resolve(ROOT, "config/recipes.generated.yaml");
const AUDIT_PATH = resolve(ROOT, "data/audit.jsonl");
const DEFAULT_PORT = 8787;
const DEFAULT_UPSTREAM = "http://127.0.0.1:9999/rpc";

// ── Helpers ────────────────────────────────────────────────────────

function usage(): void {
  console.log(`
KOTG — Local-first developer control plane over MCP

Usage:
  kotg start                Start the gateway server (port ${DEFAULT_PORT})
  kotg validate-policy      Validate config/policy.yaml
  kotg tail [--n N]         Show last N audit log entries (default: 20)
  kotg demo                 Run interactive demo with mock upstream

  kotg analyze              Cluster repeated tool calls from the audit log
  kotg propose <clusterId>  Generate a recipe from a cluster
  kotg promote <slug>       Validate and enable a generated recipe

Options:
  --port PORT               Override gateway port (default: ${DEFAULT_PORT})
  --upstream URL            Override upstream URL (default: ${DEFAULT_UPSTREAM})
  --threshold N             Override count threshold for analyze (default: 5)
  --variance N              Override variance threshold for analyze (default: 0.25)
`);
}

function parseArgs(args: string[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith("--") && i + 1 < args.length) {
      result[args[i].slice(2)] = args[i + 1];
      i++;
    }
  }
  return result;
}

// ── Commands ───────────────────────────────────────────────────────

async function cmdStart(flags: Record<string, string>): Promise<void> {
  const port = parseInt(flags.port ?? String(DEFAULT_PORT), 10);
  const upstreamUrl = flags.upstream ?? DEFAULT_UPSTREAM;

  console.log("Loading policy...");
  const policyConfig = loadPolicy(POLICY_PATH);
  console.log(`  ${policyConfig.rules.length} rules loaded.`);

  console.log("Loading recipes...");
  const recipesConfig = loadAllRecipes(RECIPES_PATH, GENERATED_RECIPES_PATH);
  console.log(`  ${recipesConfig.recipes.length} recipes loaded.`);

  // Load dynamically-imported generated handlers
  const generatedHandlers = await loadGeneratedHandlers(ROOT);
  const generatedCount = Object.keys(generatedHandlers).length;
  if (generatedCount > 0) {
    console.log(`  ${generatedCount} generated handler(s) loaded.`);
  }

  const recipeRegistry = new RecipeRegistry(recipesConfig, generatedHandlers);

  const auditWriter = new AuditWriter(AUDIT_PATH);

  console.log(`Starting gateway on http://127.0.0.1:${port}/rpc`);
  console.log(`Upstream: ${upstreamUrl}`);
  console.log(`Audit log: ${AUDIT_PATH}`);

  await createGateway({
    port,
    host: "127.0.0.1",
    policyConfig,
    recipeRegistry,
    auditWriter,
    upstreamUrl,
  });

  console.log("\nKOTG gateway is running. Press Ctrl+C to stop.\n");
}

function cmdValidatePolicy(): void {
  console.log(`Validating ${POLICY_PATH}...`);
  const errors = validatePolicy(POLICY_PATH);
  if (errors.length === 0) {
    console.log("Policy is valid.");
  } else {
    console.error("Policy validation failed:");
    for (const e of errors) {
      console.error(`  - ${e}`);
    }
    process.exit(1);
  }
}

function cmdTail(flags: Record<string, string>): void {
  const n = parseInt(flags.n ?? "20", 10);
  const records = tailAuditLog(AUDIT_PATH, n);

  if (records.length === 0) {
    console.log("No audit records found. Run `kotg demo` to generate some.");
    return;
  }

  console.log(`Last ${records.length} audit records:\n`);
  for (const record of records) {
    console.log(formatAuditRecord(record));
  }
}

// ── Condensation commands ──────────────────────────────────────────

function cmdAnalyze(flags: Record<string, string>): void {
  const countThreshold = parseInt(flags.threshold ?? "5", 10);
  const varianceThreshold = parseFloat(flags.variance ?? "0.25");

  console.log("Reading audit log...");
  const records = readAuditLog(AUDIT_PATH);

  if (records.length === 0) {
    console.log("No audit records found. Run `kotg demo` or `kotg start` first.");
    return;
  }

  console.log(`  ${records.length} total audit records.`);
  console.log(`  Clustering upstream tool calls (threshold: count >= ${countThreshold}, variance <= ${varianceThreshold})...\n`);

  const clusters = clusterAuditRecords(records, {
    countThreshold,
    varianceThreshold,
  });

  if (clusters.length === 0) {
    console.log("No upstream tool-call patterns found.");
    console.log("Ensure you have audit records for allowed upstream calls.");
    return;
  }

  console.log(formatClusters(clusters));

  const candidates = clusters.filter((c) => c.candidate);
  console.log();
  if (candidates.length > 0) {
    console.log(`${candidates.length} candidate(s) ready for proposal.`);
    console.log(`Run: kotg propose <clusterId>  (e.g., kotg propose ${candidates[0].clusterId})`);
  } else {
    console.log("No candidates meet the thresholds yet.");
    console.log("Keep using tools through the gateway to build up patterns,");
    console.log("or lower thresholds with --threshold and --variance flags.");
  }
}

function cmdPropose(clusterId: string, flags: Record<string, string>): void {
  if (!clusterId) {
    console.error("Usage: kotg propose <clusterId>");
    console.error("Run `kotg analyze` first to see available clusters.");
    process.exit(1);
  }

  // Re-run clustering to find the cluster by ID
  const countThreshold = parseInt(flags.threshold ?? "5", 10);
  const varianceThreshold = parseFloat(flags.variance ?? "0.25");

  const records = readAuditLog(AUDIT_PATH);
  const clusters = clusterAuditRecords(records, {
    countThreshold,
    varianceThreshold,
  });

  const cluster = clusters.find((c) => c.clusterId === clusterId);
  if (!cluster) {
    console.error(`Cluster "${clusterId}" not found.`);
    console.error("Run `kotg analyze` to see available clusters.");
    process.exit(1);
  }

  console.log(`Proposing recipe from cluster ${clusterId}...`);
  console.log(`  Tool: ${cluster.toolName}`);
  console.log(`  Count: ${cluster.count}`);
  console.log(`  Variance: ${cluster.varianceScore.toFixed(2)}`);
  console.log();

  const result = proposeFromCluster(cluster, ROOT);

  console.log("Generated files:");
  console.log(`  Handler:    ${result.handlerPath}`);
  console.log(`  Fixtures:   ${result.fixturesDir}/ (${result.fixtureCount} file(s))`);
  console.log(`  README:     ${result.readmePath}`);
  console.log(`  Recipe:     ${result.recipesYamlPath}`);
  console.log();
  console.log("Next steps:");
  console.log(`  1. Edit the handler at ${result.handlerPath}`);
  console.log("  2. Replace the pass-through with deterministic logic");
  console.log("  3. Test against the fixtures");
  console.log(`  4. Run: kotg promote ${result.slug}`);
}

function cmdPromote(slug: string): void {
  if (!slug) {
    console.error("Usage: kotg promote <slug>");
    console.error("Run `kotg analyze` and `kotg propose` first.");
    process.exit(1);
  }

  console.log(`Promoting recipe "${slug}"...`);
  console.log();

  const result = promoteRecipe(slug, ROOT);

  if (result.success) {
    console.log(result.message);
  } else {
    console.error(result.message);
    process.exit(1);
  }
}

// ── Demo ───────────────────────────────────────────────────────────

/**
 * Mock upstream MCP server for demo purposes.
 * Echoes back the tool name and arguments as the "result".
 */
function startMockUpstream(port: number): Promise<ReturnType<typeof createServer>> {
  return new Promise((resolvePromise) => {
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => { body += chunk; });
      req.on("end", () => {
        try {
          const rpc = JSON.parse(body);
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({
            id: rpc.id,
            result: {
              _mock: true,
              tool: rpc.params?.name,
              echo: rpc.params?.arguments,
              message: "This response came from the mock upstream MCP server.",
            },
          }));
        } catch {
          res.writeHead(400, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "Invalid JSON" }));
        }
      });
    });

    server.listen(port, "127.0.0.1", () => {
      resolvePromise(server);
    });
  });
}

async function sendRpcCall(
  gatewayUrl: string,
  toolName: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const res = await fetch(gatewayUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      id: String(Date.now()),
      method: "tools.call",
      params: { name: toolName, arguments: args },
    }),
  });
  return res.json();
}

async function cmdDemo(): Promise<void> {
  const MOCK_PORT = 9999;
  const GATEWAY_PORT = DEFAULT_PORT;
  const gatewayUrl = `http://127.0.0.1:${GATEWAY_PORT}/rpc`;

  console.log("=".repeat(60));
  console.log("  KOTG Demo — Local MCP Control Plane");
  console.log("=".repeat(60));
  console.log();

  // Start mock upstream
  console.log("[1/6] Starting mock upstream MCP server on port", MOCK_PORT);
  const mockServer = await startMockUpstream(MOCK_PORT);

  // Start gateway
  console.log("[2/6] Starting KOTG gateway on port", GATEWAY_PORT);
  const policyConfig = loadPolicy(POLICY_PATH);
  const recipesConfig = loadRecipes(RECIPES_PATH);
  const recipeRegistry = new RecipeRegistry(recipesConfig);
  const auditWriter = new AuditWriter(AUDIT_PATH);

  const gateway = await createGateway({
    port: GATEWAY_PORT,
    host: "127.0.0.1",
    policyConfig,
    recipeRegistry,
    auditWriter,
    upstreamUrl: `http://127.0.0.1:${MOCK_PORT}/rpc`,
  });

  console.log();

  // Test 1: Allowed upstream call
  console.log("-".repeat(60));
  console.log("[3/6] Sending ALLOWED upstream call: search.query");
  console.log("-".repeat(60));
  const r1 = await sendRpcCall(gatewayUrl, "search.query", { q: "test query" });
  console.log(JSON.stringify(r1, null, 2));
  console.log();

  // Test 2: Denied call
  console.log("-".repeat(60));
  console.log("[4/6] Sending DENIED call: filesystem.write");
  console.log("-".repeat(60));
  const r2 = await sendRpcCall(gatewayUrl, "filesystem.write", { path: "/etc/passwd", content: "bad" });
  console.log(JSON.stringify(r2, null, 2));
  console.log();

  // Test 3: Recipe call
  console.log("-".repeat(60));
  console.log("[5/6] Sending RECIPE call: util.sha256");
  console.log("-".repeat(60));
  const r3 = await sendRpcCall(gatewayUrl, "util.sha256", { input: "hello world" });
  console.log(JSON.stringify(r3, null, 2));
  console.log();

  // Summary
  console.log("=".repeat(60));
  console.log("[6/6] Demo complete!");
  console.log("=".repeat(60));
  console.log();
  console.log("Audit log written to:", AUDIT_PATH);
  console.log();
  console.log("Recent audit entries:");
  const records = tailAuditLog(AUDIT_PATH, 5);
  for (const record of records) {
    console.log("  " + formatAuditRecord(record));
  }
  console.log();
  console.log("Try these next:");
  console.log("  kotg tail --n 20       View audit log");
  console.log("  kotg validate-policy   Check your policy");
  console.log("  kotg start             Run the gateway standalone");
  console.log("  kotg analyze           Cluster repeated tool calls");

  // Cleanup
  await gateway.close();
  mockServer.close();
}

// ── Main ───────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const command = args[0];
  const positional = args[1]; // For propose <clusterId> and promote <slug>
  const flags = parseArgs(args.slice(1));

  switch (command) {
    case "start":
      await cmdStart(flags);
      break;
    case "validate-policy":
      cmdValidatePolicy();
      break;
    case "tail":
      cmdTail(flags);
      break;
    case "demo":
      await cmdDemo();
      break;
    case "analyze":
      cmdAnalyze(flags);
      break;
    case "propose":
      cmdPropose(positional, flags);
      break;
    case "promote":
      cmdPromote(positional);
      break;
    default:
      usage();
      process.exit(command ? 1 : 0);
  }
}

main().catch((err) => {
  console.error("Fatal error:", err.message);
  process.exit(1);
});

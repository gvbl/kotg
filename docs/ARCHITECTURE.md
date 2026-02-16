# KOTG Architecture

## Overview

KOTG is a local HTTP proxy that intercepts MCP-style JSON-RPC tool calls. It evaluates policy, optionally handles calls locally via recipes, and otherwise forwards to an upstream MCP server. Every request is audit-logged.

## Request Flow

```
Agent Client (Claude, Cursor, custom agent, etc.)
     |
     |  POST /rpc
     |  { id, method: "tools.call", params: { name, arguments } }
     |
     v
+--------------------------------------------------+
|                   KOTG Gateway                    |
|                                                   |
|  1. Parse & Validate JSON-RPC envelope            |
|     |                                             |
|     v                                             |
|  2. Policy Engine                                 |
|     - Load rules from policy.yaml                 |
|     - Match tool name against glob patterns       |
|     - Check parameter constraints                 |
|     - Apply specificity + deny-wins precedence    |
|     |                                             |
|     |-- DENIED --> Return { error: POLICY_DENIED }|
|     |              + audit log entry              |
|     |                                             |
|     v                                             |
|  3. Recipe Registry                               |
|     - Check if tool name matches a recipe         |
|     |                                             |
|     |-- MATCH --> Execute local handler           |
|     |             Return result                   |
|     |             + audit log entry               |
|     |                                             |
|     v                                             |
|  4. Upstream Proxy                                |
|     - Forward full JSON-RPC request               |
|     - Return upstream response                    |
|     + audit log entry                             |
|                                                   |
+--------------------------------------------------+
     |
     v
  data/audit.jsonl  (append-only JSONL)
```

## Component Details

### Gateway Server (`src/gateway/server.ts`)

The HTTP server built on Fastify. Responsibilities:

- Listen on configurable port (default 8787)
- Parse incoming POST /rpc requests
- Validate JSON-RPC envelope structure
- Orchestrate the policy → recipe → proxy pipeline
- Return structured JSON responses
- Assign unique request IDs for audit correlation

The server does **not** manage its own configuration loading — it receives pre-loaded policy, recipes, and audit writer via constructor options. This makes testing straightforward.

### Policy Engine (`src/policy/loader.ts`, `src/policy/matcher.ts`)

Two files with clear separation:

**Loader**: Reads YAML, validates structure, returns typed `PolicyConfig`. Strict validation — unknown keys or malformed rules cause errors.

**Matcher**: Evaluates a tool call against all rules. Returns the winning rule's decision.

Matching algorithm:
1. For each rule, check if the tool name matches the glob pattern (via `minimatch`)
2. If the rule has parameter constraints, verify they match
3. Score each matching rule by specificity (exact > prefix glob > wildcard)
4. Among ties, deny beats allow
5. Return the highest-priority match

```
Rule: "filesystem.write"     specificity = 150 (exact)
Rule: "filesystem.*"         specificity = 55  (prefix glob)
Rule: "*"                    specificity = 0   (catch-all)
```

### Recipe Registry (`src/recipes/registry.ts`, `src/recipes/loader.ts`)

Recipes are deterministic local functions registered by tool name. The registry:

1. Loads recipe definitions from YAML
2. Maps each definition's `handler` field to a statically imported function
3. Provides `has(toolName)` and `execute(toolName, args)` methods

Recipe handlers are pure functions in `src/recipes/handlers/`. They must:
- Accept `Record<string, unknown>` arguments
- Return `{ result: unknown }`
- Be deterministic (same input → same output)
- Have no side effects (no network, no disk writes)

### Upstream Proxy (`src/gateway/proxy.ts`)

Forwards the full JSON-RPC request body to the configured upstream URL via HTTP POST. Handles:

- Timeout (30s default)
- Non-2xx responses → structured error
- Network failures → structured error
- Successful responses → parsed and returned

### Audit System (`src/audit/writer.ts`, `src/audit/reader.ts`)

**Writer**: Appends one JSONL line per request. The record includes:
- Timestamp, request ID, tool name
- Allow/deny decision and rule ID
- Routing destination (recipe/upstream/denied)
- Duration in milliseconds
- SHA-256 hash of parameters (for correlation without logging sensitive values)
- Error message if applicable

**Reader**: Reads the JSONL file, parses records, supports tail operations. Used by the CLI's `tail` command.

### CLI (`src/index.ts`)

Simple command dispatcher:
- `start` — loads config, starts gateway
- `validate-policy` — loads and validates policy.yaml
- `tail` — reads audit log
- `demo` — starts mock upstream + gateway, sends test calls, shows results

## Data Flow Diagram

```
policy.yaml ──┐
              ├──> Gateway ──> Audit Writer ──> data/audit.jsonl
recipes.yaml ─┘       |
                       |
                       ├──> Recipe Handler (local)
                       |
                       └──> Upstream MCP Server (remote)
```

## Extension Points

KOTG is designed to be extended at several layers:

1. **New recipe handlers**: Add a file in `src/recipes/handlers/`, register in the handler map, add a YAML entry.

2. **New policy constraint types**: Add a new field to `ParamConstraint` in types.ts, implement matching logic in `matcher.ts`.

3. **Multiple upstreams**: The proxy accepts a URL per-call. A routing layer could map tool name prefixes to different upstream URLs.

4. **Policy hot-reload**: Watch `policy.yaml` for changes and reload without restart. The loader is stateless — just call it again.

5. **Structured audit queries**: The JSONL format supports external tools (jq, DuckDB, custom readers). A future indexer could write to SQLite for richer queries.

6. **Middleware pipeline**: The gateway's request handling could be refactored into a middleware chain, allowing plugins to hook into the request lifecycle.

See [docs/EXTENDING.md](EXTENDING.md) for detailed guidance.

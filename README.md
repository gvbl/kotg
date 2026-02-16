# KOTG — Keeper of the Gate

**Local-first developer control plane over MCP.**

KOTG is a lightweight proxy that sits between AI agent clients and MCP (Model Context Protocol) servers. It enforces policy rules, logs every request, and provides deterministic local "recipes" — all running on your machine, under your control.

## What KOTG Is

- A **policy enforcement layer** that allows/denies MCP tool calls based on configurable rules
- A **structured audit log** for every tool call that flows through the system
- A **local recipe engine** for deterministic operations that don't need upstream servers
- A **developer safety tool** — not an agent framework, not a chatbot wrapper

## What KOTG Is Not

- Not an agent orchestrator or framework
- Not a replacement for MCP servers
- Not a cloud service — it runs locally, for you
- Not a security boundary against malicious agents (see [SECURITY.md](docs/SECURITY.md))

## Why It Exists

As AI agents gain access to more tools through MCP, developers need a local control point to:

1. **See** what tools agents are calling, with what parameters
2. **Control** which tools are allowed and with what constraints
3. **Audit** the full history of tool calls for debugging and compliance
4. **Shortcut** common deterministic operations without round-tripping to upstream

KOTG provides this without requiring changes to the agent or the MCP server.

## Quickstart

```bash
# Clone and install
git clone <repo-url> kotg
cd kotg
pnpm install

# Validate your policy
pnpm run validate

# Run the demo (starts mock upstream + gateway, sends test calls)
pnpm run demo
```

## Demo

The demo starts a mock upstream MCP server and the KOTG gateway, then sends three requests:

1. **Allowed upstream call** (`search.query`) — proxied to mock upstream, result returned
2. **Denied call** (`filesystem.write`) — blocked by policy, structured error returned
3. **Recipe call** (`util.sha256`) — handled locally, no upstream contact

```bash
pnpm run demo
```

You'll see the full request/response for each call and the audit log entries.

## CLI Commands

```bash
# Start the gateway (default port 8787)
pnpm run dev -- start

# Start with custom port and upstream
pnpm run dev -- start --port 9000 --upstream http://localhost:3000/rpc

# Validate policy configuration
pnpm run dev -- validate-policy

# View recent audit log entries
pnpm run dev -- tail --n 20

# Run the full demo
pnpm run dev -- demo
```

## Architecture Summary

```
Agent Client
     |
     | POST /rpc (JSON-RPC)
     v
+-----------+
|  Gateway  |  <-- KOTG
|           |
|  Policy   |--- deny --> Structured Error
|  Engine   |
|           |
|  Recipe   |--- match --> Local Handler (sha256, normalizeText, etc.)
|  Registry |
|           |
|  Proxy    |--- else --> Upstream MCP Server
+-----------+
     |
     v
  Audit Log (JSONL)
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for full sequence diagrams and component details.

## Configuration

- **Policy rules**: `config/policy.yaml` — allow/deny rules with glob patterns and parameter constraints
- **Recipes**: `config/recipes.yaml` — deterministic local tool handlers

See [docs/POLICY.md](docs/POLICY.md) and [docs/RECIPES.md](docs/RECIPES.md).

## How This Remains Valuable as Models Improve

Models will get better at tool use. That makes the control plane *more* important, not less:

- **More capable agents = more tool calls = greater need for audit trails**
- **Policy enforcement doesn't depend on model intelligence** — it's a structural guarantee
- **Deterministic recipes** provide consistent, verifiable results regardless of the calling model
- **The audit log** becomes the ground truth for what actually happened, independent of model reasoning
- **Cost control**: recipes prevent unnecessary upstream calls as agent usage scales

KOTG's value isn't in being smarter than the model — it's in being a reliable, inspectable layer that the model passes through.

## From Repetition to Tools

KOTG can detect repeated upstream tool-call patterns in the audit log and help you convert them into local recipes — turning observed behavior into deterministic local handlers.

### How It Works

```
Audit Log  ──→  Analyze  ──→  Propose  ──→  Edit  ──→  Promote
(observed)      (cluster)     (skeleton)    (human)    (enable)
```

1. **Analyze** — Cluster tool calls by name and normalized argument fingerprint
2. **Propose** — Generate a handler skeleton, fixtures, and docs from a cluster
3. **Edit** — Replace the pass-through with deterministic logic (human step)
4. **Promote** — Validate compilation and enable the recipe for routing

### Example Workflow

```bash
# 1. Generate some audit data (demo sends 3 calls including an upstream call)
#    In real use, this data accumulates as agents call tools through the gateway.
pnpm run demo

# 2. Analyze the audit log for repeated patterns
pnpm run dev -- analyze

# Output:
# ---------------------------------------------------------------------------------------
# CLUSTER     TOOL NAME                       COUNT  LAST SEEN               VARIANCE  CANDIDATE
# ---------------------------------------------------------------------------------------
# c0          search.query                        6  2026-02-16T10:30:00Z       0.00  yes
# c1          github.pr.list                      3  2026-02-16T09:15:00Z       0.33
# ---------------------------------------------------------------------------------------

# 3. Propose a recipe from a candidate cluster
pnpm run dev -- propose c0

# Creates:
#   src/recipes/handlers/generated/search-query/index.ts  (handler skeleton)
#   tools/generated/search-query/fixtures/0.json          (sample inputs)
#   tools/generated/search-query/README.md                (documentation)
#   config/recipes.generated.yaml                         (recipe entry, disabled)

# 4. Edit the handler to be deterministic
#    Open src/recipes/handlers/generated/search-query/index.ts
#    Replace the pass-through with real logic

# 5. Promote the recipe
pnpm run dev -- promote search-query

# 6. Restart the gateway — the tool now routes to your local handler
pnpm run dev -- start
```

### CLI Commands

```bash
# Analyze audit log for patterns (lower thresholds to see more clusters)
pnpm run dev -- analyze
pnpm run dev -- analyze --threshold 3 --variance 0.5

# Generate recipe from a cluster
pnpm run dev -- propose c0

# Validate and enable a generated recipe
pnpm run dev -- promote search-query
```

See [docs/EVOLUTION.md](docs/EVOLUTION.md) for design rationale — why we start from MCP tool calls, what variance score means, and why promote is explicit.

## Project Structure

```
config/
  policy.yaml                Policy rules (allow/deny/constraints)
  recipes.yaml               Deterministic local tool definitions
  recipes.generated.yaml     Auto-generated recipes (created by propose, managed by promote)

src/
  index.ts                   CLI entry point (start, demo, analyze, propose, promote, ...)
  types.ts                   Shared type definitions
  gateway/
    server.ts                Fastify HTTP server, /rpc endpoint
    proxy.ts                 Upstream MCP forwarding
  policy/
    loader.ts                YAML parsing and validation
    matcher.ts               Rule evaluation with specificity + precedence
  recipes/
    loader.ts                YAML parsing for recipe definitions (including generated)
    registry.ts              Handler lookup and execution
    generated-loader.ts      Dynamic import of generated handlers
    handlers/
      sha256.ts              SHA-256 hash recipe
      normalizeText.ts       Text normalization recipe
      generated/             Auto-generated handler skeletons (one dir per slug)
  analyze/
    normalizer.ts            Argument normalization and fingerprinting
    cluster.ts               Clustering engine for repeated tool calls
    formatter.ts             Console table output for clusters
  propose/
    generator.ts             Handler skeleton, fixture, and README generation
  promote/
    promoter.ts              Validation and recipe enablement
  audit/
    writer.ts                JSONL append-only audit logger
    reader.ts                Audit log reader and formatter

tools/
  generated/                 Fixtures and READMEs for generated recipes

docs/                        Architecture, policy, recipes, security, evolution
test/                        Tests
```

## License

MIT

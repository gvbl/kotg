# Extending KOTG

KOTG is designed as a minimal, understandable core that can be extended at well-defined points. This document covers what you can add today and what the architecture supports in the future.

## Adding New Recipe Handlers

The simplest extension. See [RECIPES.md](RECIPES.md) for the full walkthrough.

Summary:
1. Create `src/recipes/handlers/yourHandler.ts`
2. Import and add it to `HANDLER_MAP` in `src/recipes/registry.ts`
3. Add a YAML entry in `config/recipes.yaml`
4. Ensure your policy allows the tool name

Handler ideas:
- `util.base64Encode` / `util.base64Decode`
- `util.jsonValidate` — validate JSON against a schema
- `util.markdownToHtml` — convert markdown to HTML
- `util.diffStrings` — compute a text diff
- `util.uuid` — generate a UUID (note: not deterministic, document this)

## Adding New Policy Constraint Types

The policy matcher supports `equals`, `prefix`, and `oneOf`. To add a new constraint:

1. Add the field to `ParamConstraint` in `src/types.ts`:
   ```typescript
   export interface ParamConstraint {
     equals?: unknown;
     prefix?: string;
     oneOf?: unknown[];
     regex?: string;        // New constraint
   }
   ```

2. Add matching logic in `src/policy/matcher.ts` inside `paramsMatch()`:
   ```typescript
   if (constraint.regex !== undefined) {
     if (typeof value !== "string") return false;
     if (!new RegExp(constraint.regex).test(value)) return false;
   }
   ```

3. Add validation in `src/policy/loader.ts` to accept the new key.

4. Document the constraint in [POLICY.md](POLICY.md).

Constraint ideas:
- `regex` — regular expression match
- `maxLength` — string length limit
- `range` — numeric range (min/max)
- `notOneOf` — deny-list for values

## Adding Multiple Upstreams

The current proxy takes a single upstream URL. To support multiple upstreams:

### Approach: Route by tool name prefix

1. Add an `upstreams` section to a config file:
   ```yaml
   upstreams:
     github: http://localhost:3000/rpc
     search: http://localhost:3001/rpc
     default: http://localhost:9999/rpc
   ```

2. Create a `src/gateway/router.ts` that maps tool name prefixes to upstream URLs:
   ```typescript
   export function resolveUpstream(
     toolName: string,
     upstreams: Record<string, string>,
   ): string {
     const prefix = toolName.split(".")[0];
     return upstreams[prefix] ?? upstreams.default;
   }
   ```

3. Call `resolveUpstream()` in the gateway before calling `proxyToUpstream()`.

This keeps the proxy itself unchanged — it still takes a URL per call.

## Adding Middleware / Hooks

The gateway currently handles requests in a fixed pipeline. To make it extensible:

### Approach: Pre/post hooks

Define hook types:
```typescript
type PreHook = (req: RpcRequest, policyResult: PolicyResult) =>
  Promise<RpcRequest | RpcResponse>;  // Return response to short-circuit

type PostHook = (req: RpcRequest, res: RpcResponse, auditRecord: AuditRecord) =>
  Promise<RpcResponse>;
```

Register hooks in the gateway options:
```typescript
interface GatewayOptions {
  // ... existing options ...
  preHooks?: PreHook[];
  postHooks?: PostHook[];
}
```

Use cases:
- Rate limiting (pre-hook that counts requests per tool)
- Response caching (pre-hook that checks cache, post-hook that populates it)
- Metrics emission (post-hook that sends to StatsD/Prometheus)
- Request transformation (pre-hook that normalizes parameters)

## Future Evolution

These are directions the architecture supports but that aren't implemented in the MVP.

### Capability Tokens

Instead of policy rules alone, require agents to present a capability token for each tool call. The token encodes:
- Which tools the agent can call
- Parameter constraints
- Expiration time
- Issuer (which developer or system granted the capability)

This moves from "the policy file says what's allowed" to "the agent proves it's allowed." Useful in multi-agent setups where different agents have different permissions.

### Cost Tracking

Add a `cost` field to upstream responses or infer it from tool name patterns. The audit log already tracks duration; adding cost per call enables:
- Cost-per-agent reporting
- Budget enforcement (deny calls when spend exceeds threshold)
- Cost-aware routing (prefer cheaper upstreams for non-critical calls)

### Routing Intelligence

Use audit log analysis to make routing decisions:
- Cache frequent upstream calls locally
- Route to faster upstreams during peak times
- Detect and circuit-break failing upstreams

### Policy as Code

For complex policies, YAML may become limiting. Support policy functions written in TypeScript:

```typescript
export const policy: PolicyFunction = (toolName, args) => {
  if (toolName.startsWith("github.") && args.repo?.includes("production")) {
    return { allowed: false, reason: "No production repo access" };
  }
  return { allowed: true };
};
```

This allows arbitrary logic while keeping the policy engine's interface unchanged.

### Structured Audit Queries

Replace or supplement the JSONL file with SQLite for indexed queries:
- "Show me all denied calls in the last hour"
- "Which tools does agent X call most frequently?"
- "What's the p99 latency for upstream calls?"

The `AuditWriter` interface makes this a drop-in replacement — implement a `SqliteAuditWriter` with the same `log()` method.

### MCP Protocol Compliance

The current implementation uses a simplified JSON-RPC format. Full MCP protocol compliance would add:
- `initialize` / `initialized` handshake
- Capability negotiation
- Tool listing (`tools/list`)
- Resource and prompt support

The gateway architecture supports this — add handlers for each MCP method alongside the existing `tools.call` handler.

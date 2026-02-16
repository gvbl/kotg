# KOTG Recipes Reference

## Overview

Recipes are deterministic local tool handlers that KOTG executes without contacting any upstream MCP server. When an incoming tool call matches a recipe name, the gateway short-circuits the proxy and runs the handler locally.

Use recipes for:
- Pure computations (hashing, encoding, formatting)
- Operations where determinism is required (same input must always produce same output)
- Reducing upstream round-trips for common utility operations
- Operations where you don't want parameters leaving your machine

## Recipe Configuration

Recipes are defined in `config/recipes.yaml`:

```yaml
recipes:
  - name: util.sha256
    handler: sha256
    description: "Compute SHA-256 hash of the input string."

  - name: util.normalizeText
    handler: normalizeText
    description: "Trim whitespace and normalize newlines in the input text."
```

| Field         | Required | Description                                      |
|--------------|----------|--------------------------------------------------|
| `name`       | Yes      | Tool name that triggers this recipe              |
| `handler`    | Yes      | Key in the handler map (matches the function name)|
| `description`| No       | Human-readable description                        |

## Built-in Handlers

### `sha256`

Computes the SHA-256 hash of a string.

**Input:**
```json
{ "input": "hello world" }
```

**Output:**
```json
{
  "hash": "b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9",
  "algorithm": "sha256"
}
```

### `normalizeText`

Cleans up text by trimming whitespace, normalizing newlines, and collapsing blank lines.

**Input:**
```json
{ "input": "  hello\r\n\r\n\r\nworld  " }
```

**Output:**
```json
{
  "text": "hello\n\nworld\n",
  "originalLength": 25,
  "normalizedLength": 13
}
```

Operations performed:
1. `\r\n` → `\n` (Windows newlines to Unix)
2. `\r` → `\n` (old Mac newlines to Unix)
3. Trim leading/trailing whitespace
4. Collapse 3+ consecutive newlines to 2
5. Ensure trailing newline

## Adding a New Handler

### Step 1: Create the handler file

Create `src/recipes/handlers/myHandler.ts`:

```typescript
import type { RecipeHandler } from "../../types.js";

export const myHandler: RecipeHandler = (args) => {
  const input = args.input;
  if (typeof input !== "string") {
    throw new Error('myHandler requires an "input" string parameter.');
  }

  // Your deterministic logic here
  const result = input.toUpperCase();

  return { result: { text: result } };
};
```

### Step 2: Register in the handler map

Edit `src/recipes/registry.ts`:

```typescript
import { myHandler } from "./handlers/myHandler.js";

const HANDLER_MAP: Record<string, RecipeHandler> = {
  sha256,
  normalizeText,
  myHandler,  // Add this line
};
```

### Step 3: Add the YAML entry

Edit `config/recipes.yaml`:

```yaml
recipes:
  # ... existing recipes ...
  - name: util.myHandler
    handler: myHandler
    description: "Description of what this handler does."
```

### Step 4: Add a policy rule (optional but recommended)

If your policy doesn't already allow `util.*`, add a rule in `config/policy.yaml`:

```yaml
- id: allow-my-handler
  action: allow
  tool: "util.myHandler"
```

## Determinism Guidance

Recipe handlers must be deterministic. This means:

**Do:**
- Use pure functions (output depends only on input)
- Use Node.js built-in crypto for hashing
- Use string manipulation
- Return consistent data structures

**Don't:**
- Make network requests
- Read from disk (except static config loaded at startup)
- Use `Date.now()` or `Math.random()` in the output
- Mutate shared state
- Depend on environment variables at call time

The reason for this constraint: recipes are an alternative to upstream calls. If a recipe isn't deterministic, you lose the ability to reason about what the tool call will do — which defeats the purpose of local execution.

## Interaction with Policy

Recipes are checked **after** the policy engine. This means:

1. A tool call matching a recipe still needs a matching `allow` rule in the policy.
2. If policy denies the call, the recipe never executes.
3. This is intentional — you might want to temporarily disable a recipe via policy without removing it from the config.

The recommended pattern is to have an `allow-util` rule matching `util.*` in your policy.

## Audit Trail

Recipe executions are logged with `routedTo: "recipe"` in the audit log. This distinguishes them from upstream calls and denials:

```json
{
  "timestamp": "2025-01-15T10:30:00.000Z",
  "requestId": "req_1234_1",
  "toolName": "util.sha256",
  "allowed": true,
  "ruleId": "allow-util",
  "routedTo": "recipe",
  "durationMs": 1,
  "paramsHash": "a1b2c3d4e5f6g7h8"
}
```

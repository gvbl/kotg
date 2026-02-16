# KOTG Policy Reference

## Overview

The policy engine controls which MCP tool calls are allowed through the gateway. Rules are defined in `config/policy.yaml` and evaluated for every incoming request.

The policy engine is **default-deny**: if no rule matches a tool call, it is denied. Make this explicit in your config with a catch-all deny rule at the end.

## Rule Schema

```yaml
rules:
  - id: string          # Unique identifier (used in audit logs and error messages)
    action: allow|deny  # What to do when this rule matches
    tool: string        # Glob pattern to match against tool name
    params:             # Optional: parameter constraints (allow rules only)
      paramName:
        equals: value         # Exact match
        prefix: string        # String prefix match
        oneOf: [val1, val2]   # Value must be in this list
    reason: string      # Optional: human-readable explanation (shown on deny)
```

## Tool Name Matching

Tool names are matched using glob syntax (via [minimatch](https://github.com/isaacs/minimatch)):

| Pattern              | Matches                                          |
|---------------------|--------------------------------------------------|
| `github.*`          | `github.createPullRequest`, `github.listRepos`  |
| `filesystem.write`  | Only `filesystem.write` (exact)                  |
| `search.*`          | `search.web`, `search.code`, etc.                |
| `*`                 | Everything (catch-all)                           |

## Parameter Constraints

Parameter constraints are only checked for rules that already match the tool name. If a rule has constraints and the parameters don't match, **the rule is skipped entirely** (it doesn't apply to this call).

### `equals` — Exact Value Match

```yaml
- id: allow-github-pr-draft
  action: allow
  tool: "github.createPullRequest"
  params:
    draft:
      equals: true
```

Only allows `github.createPullRequest` when `draft` is exactly `true`.

### `prefix` — String Prefix Match

```yaml
- id: allow-internal-repos
  action: allow
  tool: "github.createPullRequest"
  params:
    repo:
      prefix: "myorg/"
```

Only allows PR creation for repos starting with `myorg/`.

### `oneOf` — Allowlist

```yaml
- id: allow-github-pr-base
  action: allow
  tool: "github.createPullRequest"
  params:
    base:
      oneOf: ["main", "develop"]
```

Only allows PR creation targeting `main` or `develop` branches.

### Combining Constraints

Multiple constraints on the same rule are AND-ed. All must match:

```yaml
- id: allow-github-pr-strict
  action: allow
  tool: "github.createPullRequest"
  params:
    base:
      oneOf: ["main", "develop"]
    draft:
      equals: true
```

This allows `github.createPullRequest` only when targeting `main` or `develop` AND the PR is a draft.

## Precedence Rules

When multiple rules match a tool call, precedence is determined by:

### 1. Specificity (higher wins)

Specificity is computed from the glob pattern:

- **Exact match** (no glob characters): highest specificity (`length * 10`)
- **Prefix glob** (e.g., `github.*`): medium specificity (`prefix_length * 5`)
- **Bare wildcard** (`*`): specificity 0

Example ordering (highest to lowest):
```
filesystem.write    → 150  (exact, 15 chars)
filesystem.*        → 55   (prefix, 11 chars before *)
shell.*             → 30   (prefix, 6 chars before *)
*                   → 0    (catch-all)
```

### 2. Deny Beats Allow (at same specificity)

If a deny rule and an allow rule have the same specificity score, the deny rule wins. This makes the system fail-safe: ambiguity resolves to denial.

### 3. First Match (at same specificity and action)

If multiple rules tie on both specificity and action type, the first one in the config file wins. Put your most important rules first within each tier.

## Precedence Examples

```yaml
rules:
  - id: deny-fs-write
    action: deny
    tool: "filesystem.write"    # specificity: 150

  - id: allow-fs-all
    action: allow
    tool: "filesystem.*"        # specificity: 55

  - id: default-deny
    action: deny
    tool: "*"                   # specificity: 0
```

For `filesystem.write`: both `deny-fs-write` (150) and `allow-fs-all` (55) match, but `deny-fs-write` wins on specificity.

For `filesystem.read`: `allow-fs-all` (55) and `default-deny` (0) match, `allow-fs-all` wins.

For `unknown.tool`: only `default-deny` (0) matches.

## Error Responses

When a request is denied, the gateway returns:

```json
{
  "id": "request-id",
  "error": {
    "code": "POLICY_DENIED",
    "ruleId": "deny-fs-write",
    "message": "Direct filesystem writes are not permitted through the proxy."
  }
}
```

The `ruleId` field lets agents (or their operators) understand exactly which rule caused the denial.

## Validation

Run `kotg validate-policy` to check your policy file for structural errors before starting the gateway. The validator checks:

- YAML syntax
- Required fields (`id`, `action`, `tool`)
- Valid action values
- Valid constraint structure
- No unknown keys in constraints

## Best Practices

1. **Always include a default-deny rule** at the end of your config. While KOTG denies by default when no rules match, an explicit rule makes your intent clear in audits.

2. **Use specific deny rules before broad allow rules.** Deny `shell.*` before allowing `*`.

3. **Name rules descriptively.** Rule IDs appear in audit logs and error messages. `deny-shell-exec` is better than `rule-7`.

4. **Use parameter constraints for nuance.** Rather than blocking all GitHub operations, allow them with constraints on which repos or branches are valid targets.

5. **Review the audit log** (`kotg tail`) after policy changes to verify the rules behave as expected.

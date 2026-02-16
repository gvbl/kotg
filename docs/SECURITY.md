# KOTG Security Model

## What KOTG Protects Against

KOTG is a **developer safety tool**, not a security boundary. It operates in a local trust model where the developer controls both the agent configuration and the KOTG policy.

### Threat: Accidental tool calls

An agent might call a destructive tool (e.g., `filesystem.delete`) due to a reasoning error. KOTG's policy engine blocks these calls before they reach upstream.

**Mitigation**: Deny rules for dangerous tool patterns. The agent receives a structured error and can adjust its approach.

### Threat: Parameter drift

An agent might call an allowed tool with unexpected parameters — e.g., creating a PR against `production` instead of `develop`.

**Mitigation**: Parameter constraints (`oneOf`, `prefix`, `equals`) enforce boundaries on argument values.

### Threat: Invisible tool activity

Without logging, tool calls happen in a black box between the agent and MCP server. Debugging agent behavior requires guessing.

**Mitigation**: KOTG's audit log captures every request with timing, routing, and parameter hashes. The `kotg tail` command makes this inspectable.

### Threat: Unnecessary upstream exposure

Some operations (hashing, text normalization) don't need to leave your machine. Sending them upstream leaks information unnecessarily.

**Mitigation**: Recipes handle these calls locally. The parameters never leave your machine.

## What KOTG Does NOT Protect Against

### Malicious agents

If an agent is actively trying to bypass KOTG, it can:
- Call MCP servers directly (KOTG is not a network firewall)
- Manipulate tool names or parameters to evade glob patterns
- Use encoding tricks to bypass string matching

KOTG assumes the agent is configured to route through it. It does not enforce that routing at the network level.

### Compromised upstream servers

KOTG proxies responses from upstream without validation. A malicious upstream could return crafted responses. KOTG does not inspect or sanitize upstream responses.

### Policy misconfiguration

An overly permissive policy (e.g., `allow: "*"` with no deny rules) provides no protection. Policy quality depends on the developer.

### Local system compromise

If the machine running KOTG is compromised, the attacker has access to:
- The policy file (can be modified)
- The audit log (can be deleted or tampered with)
- The gateway process (can be killed or replaced)

KOTG does not provide tamper-proof logging or integrity verification.

### Data exfiltration via allowed tools

If policy allows `github.createPullRequest`, an agent could create a PR containing sensitive data. KOTG checks *which* tools are called and *what parameters* match constraints, but it doesn't inspect the full semantic meaning of the operation.

## Design Decisions

### Why default-deny?

A misconfigured allow-list is safer than a misconfigured deny-list. If you forget to add a rule, the tool call fails (safe). If you forget a deny rule, the tool call succeeds (unsafe). Default-deny forces explicit opt-in.

### Why hash parameters instead of logging them?

Tool call parameters may contain secrets, code, or personal data. The audit log stores a truncated SHA-256 hash for correlation (you can match two calls that had the same parameters) without logging the values themselves.

If you need parameter values for debugging, add logging at the application level or configure a debug mode that logs parameters in a separate, short-lived file.

### Why no authentication on the gateway?

KOTG listens on `127.0.0.1` (localhost only). It is not exposed to the network. Adding authentication would increase complexity without meaningfully improving security for a local-only service.

If you need to expose KOTG to a network (not recommended for the MVP), add a reverse proxy with authentication in front of it.

### Why YAML for policy?

YAML is human-readable and widely understood. For a configuration file that developers edit by hand, readability matters more than schema strictness. The loader performs strict validation at startup to catch errors early.

## Recommendations

1. **Review your policy before deploying.** Run `kotg validate-policy` after every change.

2. **Keep the default-deny rule.** Resist the temptation to add `allow: "*"` for convenience.

3. **Monitor the audit log.** Run `kotg tail` periodically to verify that the right tools are being called with the right routing.

4. **Use parameter constraints.** A broad `allow: "github.*"` is riskier than specific rules with constraints.

5. **Don't expose port 8787 to the network.** KOTG has no authentication, rate limiting, or TLS. It's designed for localhost.

6. **Treat the audit log as potentially sensitive.** While parameter values aren't logged, tool names and timing information can reveal what an agent is doing.

/**
 * Tests for the policy engine: loader and matcher.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadPolicy, validatePolicy } from "../src/policy/loader.js";
import { evaluatePolicy } from "../src/policy/matcher.js";
import type { PolicyConfig } from "../src/types.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const POLICY_PATH = resolve(__dirname, "../config/policy.yaml");

// ── Loader tests ───────────────────────────────────────────────────

describe("policy loader", () => {
  it("loads the default policy.yaml without errors", () => {
    const config = loadPolicy(POLICY_PATH);
    assert.ok(config.rules.length > 0, "Should have at least one rule");
  });

  it("validates the default policy.yaml as valid", () => {
    const errors = validatePolicy(POLICY_PATH);
    assert.deepEqual(errors, [], "Should have no validation errors");
  });
});

// ── Matcher tests ──────────────────────────────────────────────────

describe("policy matcher", () => {
  const config: PolicyConfig = {
    rules: [
      { id: "deny-shell", action: "deny", tool: "shell.*", reason: "No shell." },
      { id: "deny-fs-write", action: "deny", tool: "filesystem.write", reason: "No writes." },
      { id: "allow-fs-read", action: "allow", tool: "filesystem.read" },
      { id: "allow-github-pr", action: "allow", tool: "github.createPullRequest", params: { base: { oneOf: ["main", "develop"] } } },
      { id: "allow-search", action: "allow", tool: "search.*" },
      { id: "allow-util", action: "allow", tool: "util.*" },
      { id: "default-deny", action: "deny", tool: "*", reason: "Default deny." },
    ],
  };

  it("denies shell commands", () => {
    const result = evaluatePolicy(config, "shell.exec", {});
    assert.equal(result.allowed, false);
    assert.equal(result.ruleId, "deny-shell");
  });

  it("denies filesystem.write by specific rule", () => {
    const result = evaluatePolicy(config, "filesystem.write", { path: "/tmp" });
    assert.equal(result.allowed, false);
    assert.equal(result.ruleId, "deny-fs-write");
  });

  it("allows filesystem.read", () => {
    const result = evaluatePolicy(config, "filesystem.read", { path: "/tmp" });
    assert.equal(result.allowed, true);
    assert.equal(result.ruleId, "allow-fs-read");
  });

  it("allows search tools", () => {
    const result = evaluatePolicy(config, "search.web", { q: "test" });
    assert.equal(result.allowed, true);
    assert.equal(result.ruleId, "allow-search");
  });

  it("allows util tools", () => {
    const result = evaluatePolicy(config, "util.sha256", { input: "hello" });
    assert.equal(result.allowed, true);
    assert.equal(result.ruleId, "allow-util");
  });

  it("denies unknown tools via default-deny", () => {
    const result = evaluatePolicy(config, "unknown.tool", {});
    assert.equal(result.allowed, false);
    assert.equal(result.ruleId, "default-deny");
  });

  it("allows github PR with valid base branch", () => {
    const result = evaluatePolicy(config, "github.createPullRequest", { base: "main", draft: true });
    assert.equal(result.allowed, true);
    assert.equal(result.ruleId, "allow-github-pr");
  });

  it("denies github PR with invalid base branch (falls through to default-deny)", () => {
    const result = evaluatePolicy(config, "github.createPullRequest", { base: "production" });
    assert.equal(result.allowed, false);
    // The param-constrained rule doesn't match, so it falls to default-deny
    assert.equal(result.ruleId, "default-deny");
  });

  it("specific deny beats broad allow at higher specificity", () => {
    // filesystem.write (deny, specificity 150) vs filesystem.* (no allow rule at that glob, but there is filesystem.read)
    const result = evaluatePolicy(config, "filesystem.write", {});
    assert.equal(result.allowed, false);
    assert.equal(result.ruleId, "deny-fs-write");
  });
});

describe("policy matcher - edge cases", () => {
  it("returns implicit-default-deny when no rules match at all", () => {
    const emptyConfig: PolicyConfig = { rules: [] };
    const result = evaluatePolicy(emptyConfig, "any.tool", {});
    assert.equal(result.allowed, false);
    assert.equal(result.ruleId, "implicit-default-deny");
  });

  it("deny wins over allow at same specificity", () => {
    const config: PolicyConfig = {
      rules: [
        { id: "allow-foo", action: "allow", tool: "foo.*" },
        { id: "deny-foo", action: "deny", tool: "foo.*", reason: "Nope." },
      ],
    };
    const result = evaluatePolicy(config, "foo.bar", {});
    assert.equal(result.allowed, false);
    assert.equal(result.ruleId, "deny-foo");
  });
});

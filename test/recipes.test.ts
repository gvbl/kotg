/**
 * Tests for recipe handlers and the recipe registry.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { sha256 } from "../src/recipes/handlers/sha256.js";
import { normalizeText } from "../src/recipes/handlers/normalizeText.js";
import { loadRecipes } from "../src/recipes/loader.js";
import { RecipeRegistry } from "../src/recipes/registry.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const RECIPES_PATH = resolve(__dirname, "../config/recipes.yaml");

// ── SHA-256 handler ────────────────────────────────────────────────

describe("sha256 handler", () => {
  it("hashes a known string correctly", () => {
    const result = sha256({ input: "hello world" });
    assert.deepEqual(result, {
      result: {
        hash: "b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9",
        algorithm: "sha256",
      },
    });
  });

  it("produces different hashes for different inputs", () => {
    const r1 = sha256({ input: "a" });
    const r2 = sha256({ input: "b" });
    assert.notEqual(
      (r1.result as { hash: string }).hash,
      (r2.result as { hash: string }).hash,
    );
  });

  it("is deterministic", () => {
    const r1 = sha256({ input: "determinism test" });
    const r2 = sha256({ input: "determinism test" });
    assert.deepEqual(r1, r2);
  });

  it("throws on missing input", () => {
    assert.throws(() => sha256({}), /requires an "input" string/);
  });

  it("throws on non-string input", () => {
    assert.throws(() => sha256({ input: 42 }), /requires an "input" string/);
  });
});

// ── normalizeText handler ──────────────────────────────────────────

describe("normalizeText handler", () => {
  it("trims whitespace", () => {
    const result = normalizeText({ input: "  hello  " });
    assert.equal((result.result as { text: string }).text, "hello\n");
  });

  it("normalizes Windows newlines", () => {
    const result = normalizeText({ input: "a\r\nb" });
    assert.equal((result.result as { text: string }).text, "a\nb\n");
  });

  it("normalizes old Mac newlines", () => {
    const result = normalizeText({ input: "a\rb" });
    assert.equal((result.result as { text: string }).text, "a\nb\n");
  });

  it("collapses multiple blank lines", () => {
    const result = normalizeText({ input: "a\n\n\n\nb" });
    assert.equal((result.result as { text: string }).text, "a\n\nb\n");
  });

  it("reports lengths", () => {
    const result = normalizeText({ input: "  hi  " });
    const r = result.result as { originalLength: number; normalizedLength: number };
    assert.equal(r.originalLength, 6);
    assert.equal(r.normalizedLength, 3); // "hi\n"
  });

  it("is deterministic", () => {
    const r1 = normalizeText({ input: "  test \r\n data  " });
    const r2 = normalizeText({ input: "  test \r\n data  " });
    assert.deepEqual(r1, r2);
  });

  it("throws on missing input", () => {
    assert.throws(() => normalizeText({}), /requires an "input" string/);
  });
});

// ── Recipe registry ────────────────────────────────────────────────

describe("recipe registry", () => {
  it("loads default recipes.yaml", () => {
    const config = loadRecipes(RECIPES_PATH);
    assert.equal(config.recipes.length, 2);
  });

  it("builds registry from config", () => {
    const config = loadRecipes(RECIPES_PATH);
    const registry = new RecipeRegistry(config);
    assert.ok(registry.has("util.sha256"));
    assert.ok(registry.has("util.normalizeText"));
    assert.ok(!registry.has("util.nonexistent"));
  });

  it("executes sha256 through registry", async () => {
    const config = loadRecipes(RECIPES_PATH);
    const registry = new RecipeRegistry(config);
    const result = await registry.execute("util.sha256", { input: "test" });
    assert.ok(result.result);
  });

  it("throws for unknown handler in config", () => {
    assert.throws(
      () => new RecipeRegistry({ recipes: [{ name: "bad", handler: "nonexistent" }] }),
      /unknown handler/,
    );
  });
});

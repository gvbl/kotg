/**
 * Recipe promoter for the condensation loop.
 *
 * `kotg promote <slug>` validates that a generated handler compiles correctly,
 * then enables the recipe so the gateway will route matching tool calls to it.
 *
 * Promotion flow:
 *   1. Verify the handler file exists at src/recipes/handlers/generated/<slug>/index.ts
 *   2. Verify the recipe entry exists in config/recipes.generated.yaml
 *   3. Run `tsc --noEmit` to check the handler compiles in the project context
 *   4. Set enabled: true in recipes.generated.yaml
 *   5. Report success (user must restart gateway to pick up the change)
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { execSync } from "node:child_process";
import yaml from "js-yaml";
import type { GeneratedRecipeEntry } from "../types.js";

// ── Internal helpers ────────────────────────────────────────────────

interface GeneratedRecipesFile {
  recipes: GeneratedRecipeEntry[];
}

function loadGeneratedRecipesFile(path: string): GeneratedRecipesFile {
  if (!existsSync(path)) {
    return { recipes: [] };
  }
  const raw = readFileSync(path, "utf-8");
  const doc = yaml.load(raw) as Record<string, unknown> | null;
  if (!doc || !Array.isArray(doc.recipes)) {
    return { recipes: [] };
  }
  return { recipes: doc.recipes as GeneratedRecipeEntry[] };
}

function saveGeneratedRecipesFile(
  path: string,
  data: GeneratedRecipesFile,
): void {
  const header = [
    "# Auto-generated recipes — managed by `kotg propose` and `kotg promote`.",
    "# Do not edit manually; use the CLI commands instead.",
    "",
  ].join("\n");

  const body = yaml.dump(data, {
    lineWidth: 120,
    noRefs: true,
    quotingType: '"',
  });

  writeFileSync(path, header + body, "utf-8");
}

// ── Public API ──────────────────────────────────────────────────────

export interface PromoteResult {
  success: boolean;
  slug: string;
  toolName: string;
  message: string;
}

/**
 * Promote a generated recipe: validate compilation and enable it.
 *
 * @param slug - The recipe slug (e.g. "search-query")
 * @param rootDir - Project root directory
 * @returns Result with success flag and message
 */
export function promoteRecipe(slug: string, rootDir: string): PromoteResult {
  // ── 1. Verify handler file exists ──────────────────────────────
  const handlerPath = resolve(
    rootDir,
    "src/recipes/handlers/generated",
    slug,
    "index.ts",
  );

  if (!existsSync(handlerPath)) {
    return {
      success: false,
      slug,
      toolName: "",
      message: `Handler not found: ${handlerPath}\nRun \`kotg propose <clusterId>\` first to generate the handler.`,
    };
  }

  // ── 2. Verify recipe entry exists in recipes.generated.yaml ────
  const recipesPath = resolve(rootDir, "config/recipes.generated.yaml");
  const genRecipes = loadGeneratedRecipesFile(recipesPath);
  const entry = genRecipes.recipes.find((r) => r.slug === slug);

  if (!entry) {
    return {
      success: false,
      slug,
      toolName: "",
      message: `No recipe entry found for slug "${slug}" in ${recipesPath}.\nRun \`kotg propose <clusterId>\` first.`,
    };
  }

  if (entry.enabled) {
    return {
      success: true,
      slug,
      toolName: entry.name,
      message: `Recipe "${entry.name}" (${slug}) is already promoted and enabled.`,
    };
  }

  // ── 3. Validate compilation ────────────────────────────────────
  try {
    execSync("npx tsc --noEmit", {
      cwd: rootDir,
      stdio: "pipe",
      timeout: 30_000,
    });
  } catch (err) {
    const stderr = (err as { stderr?: Buffer }).stderr?.toString() ?? "";
    return {
      success: false,
      slug,
      toolName: entry.name,
      message: `TypeScript compilation failed. Fix errors in ${handlerPath} and try again.\n\n${stderr}`,
    };
  }

  // ── 4. Enable the recipe ───────────────────────────────────────
  entry.enabled = true;
  saveGeneratedRecipesFile(recipesPath, genRecipes);

  return {
    success: true,
    slug,
    toolName: entry.name,
    message: [
      `Recipe "${entry.name}" (${slug}) promoted successfully!`,
      "",
      "The recipe is now enabled in config/recipes.generated.yaml.",
      "Restart the gateway (`kotg start`) to begin routing calls to the local handler.",
    ].join("\n"),
  };
}

/**
 * Recipe loader — reads recipes.yaml (and optionally recipes.generated.yaml)
 * into a typed RecipesConfig.
 *
 * The generated recipes file is created by `kotg propose` and contains
 * auto-generated recipe entries. Only entries with `enabled: true` (set
 * by `kotg promote`) are included in the merged config.
 */

import { readFileSync, existsSync } from "node:fs";
import yaml from "js-yaml";
import type { RecipesConfig, RecipeDefinition, GeneratedRecipeEntry } from "../types.js";

function validateRecipe(entry: unknown, index: number): RecipeDefinition {
  if (typeof entry !== "object" || entry === null) {
    throw new Error(`Recipe at index ${index} is not an object.`);
  }
  const r = entry as Record<string, unknown>;
  if (typeof r.name !== "string" || r.name.length === 0) {
    throw new Error(`Recipe at index ${index} is missing a valid "name".`);
  }
  if (typeof r.handler !== "string" || r.handler.length === 0) {
    throw new Error(`Recipe "${r.name}" is missing a valid "handler".`);
  }
  return {
    name: r.name,
    handler: r.handler,
    description: typeof r.description === "string" ? r.description : undefined,
  };
}

export function loadRecipes(path: string): RecipesConfig {
  const raw = readFileSync(path, "utf-8");
  const doc = yaml.load(raw) as Record<string, unknown>;

  if (!doc || typeof doc !== "object") {
    throw new Error("Recipes file is empty or not a valid YAML object.");
  }
  if (!Array.isArray(doc.recipes)) {
    throw new Error('Recipes file must contain a top-level "recipes" array.');
  }

  const recipes = doc.recipes.map((r: unknown, i: number) => validateRecipe(r, i));
  return { recipes };
}

/**
 * Load generated recipes from recipes.generated.yaml and return only
 * the enabled ones as RecipeDefinitions.
 *
 * Returns an empty config if the file doesn't exist or has no enabled entries.
 * Never throws — generated recipes are optional.
 */
export function loadGeneratedRecipes(path: string): RecipesConfig {
  if (!existsSync(path)) {
    return { recipes: [] };
  }

  try {
    const raw = readFileSync(path, "utf-8");
    const doc = yaml.load(raw) as Record<string, unknown> | null;

    if (!doc || !Array.isArray(doc.recipes)) {
      return { recipes: [] };
    }

    const enabled = (doc.recipes as GeneratedRecipeEntry[])
      .filter((r) => r.enabled === true)
      .map((r) => ({
        name: r.name,
        handler: r.handler,
        description: r.description,
      }));

    return { recipes: enabled };
  } catch {
    // Generated recipes file is malformed — skip silently.
    // The user can fix it or regenerate with `kotg propose`.
    return { recipes: [] };
  }
}

/**
 * Load and merge both recipes.yaml and recipes.generated.yaml (if present).
 *
 * Hand-written recipes come first; generated-and-promoted recipes are appended.
 * If a generated recipe has the same name as a hand-written one, the
 * hand-written one takes precedence (generated entry is skipped).
 */
export function loadAllRecipes(
  recipesPath: string,
  generatedRecipesPath: string,
): RecipesConfig {
  const base = loadRecipes(recipesPath);
  const generated = loadGeneratedRecipes(generatedRecipesPath);

  // Deduplicate: hand-written recipes win over generated ones
  const existingNames = new Set(base.recipes.map((r) => r.name));
  const newRecipes = generated.recipes.filter(
    (r) => !existingNames.has(r.name),
  );

  return {
    recipes: [...base.recipes, ...newRecipes],
  };
}

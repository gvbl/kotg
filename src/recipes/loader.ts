/**
 * Recipe loader — reads recipes.yaml into typed RecipesConfig.
 */

import { readFileSync } from "node:fs";
import yaml from "js-yaml";
import type { RecipesConfig, RecipeDefinition } from "../types.js";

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

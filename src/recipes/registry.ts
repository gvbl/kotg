/**
 * Recipe registry — maps tool names to local handler functions.
 *
 * Handler modules are imported statically. For an MVP this is fine; a plugin
 * system could use dynamic imports keyed by handler name later.
 */

import type { RecipesConfig, RecipeHandler } from "../types.js";
import { sha256 } from "./handlers/sha256.js";
import { normalizeText } from "./handlers/normalizeText.js";

// Static map of handler name → function.
// Adding a new handler means: create the file, import it, add it here.
const HANDLER_MAP: Record<string, RecipeHandler> = {
  sha256,
  normalizeText,
};

export class RecipeRegistry {
  private nameToHandler = new Map<string, RecipeHandler>();

  constructor(config: RecipesConfig) {
    for (const recipe of config.recipes) {
      const handler = HANDLER_MAP[recipe.handler];
      if (!handler) {
        throw new Error(
          `Recipe "${recipe.name}" references unknown handler "${recipe.handler}". ` +
          `Available handlers: ${Object.keys(HANDLER_MAP).join(", ")}`,
        );
      }
      this.nameToHandler.set(recipe.name, handler);
    }
  }

  /** Returns true if the tool name is handled by a local recipe. */
  has(toolName: string): boolean {
    return this.nameToHandler.has(toolName);
  }

  /** Execute a recipe handler. Throws if the tool name isn't registered. */
  async execute(toolName: string, args: Record<string, unknown>) {
    const handler = this.nameToHandler.get(toolName);
    if (!handler) {
      throw new Error(`No recipe handler registered for "${toolName}".`);
    }
    return handler(args);
  }
}

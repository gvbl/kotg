/**
 * Recipe registry — maps tool names to local handler functions.
 *
 * Static handlers (sha256, normalizeText) are imported at module load.
 * Generated handlers (from `kotg propose` + `kotg promote`) are loaded
 * dynamically at startup via the extraHandlers parameter.
 */

import type { RecipesConfig, RecipeHandler } from "../types.js";
import { sha256 } from "./handlers/sha256.js";
import { normalizeText } from "./handlers/normalizeText.js";

// Static map of handler name → function.
// Adding a new built-in handler: create the file, import it, add it here.
const HANDLER_MAP: Record<string, RecipeHandler> = {
  sha256,
  normalizeText,
};

export class RecipeRegistry {
  private nameToHandler = new Map<string, RecipeHandler>();

  /**
   * @param config - Merged recipes config (hand-written + generated)
   * @param extraHandlers - Additional handler functions, typically from
   *   dynamically-imported generated handlers. Keys are handler names
   *   like "generated/search-query".
   */
  constructor(config: RecipesConfig, extraHandlers?: Record<string, RecipeHandler>) {
    const allHandlers = { ...HANDLER_MAP, ...(extraHandlers ?? {}) };

    for (const recipe of config.recipes) {
      const handler = allHandlers[recipe.handler];
      if (!handler) {
        throw new Error(
          `Recipe "${recipe.name}" references unknown handler "${recipe.handler}". ` +
          `Available handlers: ${Object.keys(allHandlers).join(", ")}`,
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

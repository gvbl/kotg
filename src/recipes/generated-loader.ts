/**
 * Dynamic loader for generated recipe handlers.
 *
 * Scans src/recipes/handlers/generated/<slug>/index.ts and dynamically
 * imports each handler module. Returns a map of handler names (e.g.
 * "generated/search-query") to handler functions.
 *
 * Requires tsx to be loaded (via --import tsx) for .ts file imports.
 */

import { readdirSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { RecipeHandler } from "../types.js";

/**
 * Load all generated handler modules from the generated handlers directory.
 *
 * Returns a Record mapping handler name → handler function:
 *   { "generated/search-query": handlerFn, ... }
 *
 * Silently skips directories that don't have a valid handler export.
 */
export async function loadGeneratedHandlers(
  rootDir: string,
): Promise<Record<string, RecipeHandler>> {
  const generatedDir = resolve(rootDir, "src/recipes/handlers/generated");

  if (!existsSync(generatedDir)) {
    return {};
  }

  const handlers: Record<string, RecipeHandler> = {};

  const slugs = readdirSync(generatedDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);

  for (const slug of slugs) {
    const handlerPath = resolve(generatedDir, slug, "index.ts");
    if (!existsSync(handlerPath)) continue;

    try {
      // Dynamic import using file URL — works with tsx loader registered
      const mod = await import(pathToFileURL(handlerPath).href);

      // Accept either named `handler` export or default export
      const handlerFn: RecipeHandler | undefined =
        typeof mod.handler === "function"
          ? mod.handler
          : typeof mod.default === "function"
            ? mod.default
            : undefined;

      if (handlerFn) {
        handlers[`generated/${slug}`] = handlerFn;
      } else {
        console.warn(
          `Warning: generated handler at ${handlerPath} has no "handler" or default export. Skipping.`,
        );
      }
    } catch (err) {
      console.warn(
        `Warning: failed to load generated handler "${slug}": ${(err as Error).message}`,
      );
    }
  }

  return handlers;
}

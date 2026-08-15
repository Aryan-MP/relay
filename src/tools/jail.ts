import { resolve, sep } from "node:path";

const PROJECT_ROOT = process.cwd();

// Resolves a tool-provided path against the project root and rejects
// anything that escapes it (via "../", an absolute path elsewhere, etc.).
// This is the whole working-directory jail: no container, just a boundary
// check before any fs call.
export function resolveInJail(inputPath: string): string {
  const resolved = resolve(PROJECT_ROOT, inputPath);
  if (resolved !== PROJECT_ROOT && !resolved.startsWith(PROJECT_ROOT + sep)) {
    throw new Error(`path escapes project root: "${inputPath}" resolved to "${resolved}"`);
  }
  return resolved;
}

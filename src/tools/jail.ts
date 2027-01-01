import { lstatSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";

// Follows symlinks for the part of the path that exists, and keeps the rest
// as is, so a file that is about to be created can be checked too. A symlink
// to a missing target throws: writing through it would create the target.
function realPathOf(path: string): string {
  if (lstatSync(path, { throwIfNoEntry: false })) return realpathSync(path);
  const parent = dirname(path);
  return parent === path ? path : join(realPathOf(parent), basename(path));
}

export function isInJail(inputPath: string): boolean {
  const root = realpathSync(process.cwd());
  try {
    const real = realPathOf(resolve(root, inputPath));
    return real === root || real.startsWith(root + sep);
  } catch {
    return false;
  }
}

// Resolves a tool-provided path against the project root and rejects
// anything that leaves it: "../", an absolute path elsewhere, or a symlink
// that points outside. This is the whole working-directory jail: no
// container, just a boundary check before any fs call.
export function resolveInJail(inputPath: string): string {
  if (!isInJail(inputPath)) throw new Error(`path escapes project root: "${inputPath}"`);
  return realPathOf(resolve(realpathSync(process.cwd()), inputPath));
}

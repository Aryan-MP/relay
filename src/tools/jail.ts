import { lstatSync, realpathSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { ToolError } from "./types.js";

// Follows links for the part of the path that exists, and keeps the rest as
// is, so a file that is about to be created can be checked too. A link to a
// missing target throws: writing through it would create the target.
function realPathOf(path: string): string {
  if (lstatSync(path, { throwIfNoEntry: false })) return realpathSync(path);
  const parent = dirname(path);
  return parent === path ? path : join(realPathOf(parent), basename(path));
}

export function isInJail(root: string, path: string): boolean {
  try {
    const real = realPathOf(resolve(root, path));
    return real === root || real.startsWith(root + sep);
  } catch {
    return false;
  }
}

/** The real path inside the project, or an error for anything that leaves it: "..", another absolute path, a link. */
export function resolveInJail(root: string, path: string): string {
  if (!isInJail(root, path)) throw new ToolError(`${path} is outside the project`);
  return realPathOf(resolve(root, path));
}

/** Files that usually hold secrets. Commands can't read them; read_file asks first; search skips them. */
export const PRIVATE_GLOBS = ["**/.env", "**/.env.*", "**/*.pem", "**/*.key", "**/id_rsa", "**/id_ed25519", "**/.npmrc", "**/.netrc"];

export function isPrivate(path: string): boolean {
  const name = basename(path).toLowerCase();
  if (/^\.env\.(example|sample|template)$/.test(name)) return false;
  return /^(\.env(\..*)?|.*\.(pem|key)|id_rsa|id_ed25519|\.npmrc|\.netrc)$/.test(name);
}

const first = (root: string, real: string) => relative(root, real).split(sep).map((part) => part.toLowerCase());

/** Relay's own settings and git's insides: no tool may write there, with or without permission. */
export function isProtected(root: string, real: string): boolean {
  const parts = first(root, real);
  return parts[0] === ".relay" || parts.includes(".git");
}

/** Files that other programs run or trust by themselves, outside the sandbox. */
export function runsElsewhere(root: string, real: string): boolean {
  const parts = first(root, real);
  return (
    parts.some((p) => [".vscode", ".idea", ".claude", ".cursor", ".husky", ".devcontainer"].includes(p)) ||
    [".envrc", ".mcp.json", ".gitmodules", ".gitconfig", ".bashrc", ".zshrc", ".profile"].includes(parts.at(-1)!)
  );
}

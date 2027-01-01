import { relative, sep } from "node:path";
import { plainName } from "./inside.js";

/** The same files as isPrivate, for the sandbox. */
export const PRIVATE_GLOBS = ["**/.env", "**/.env.*", "**/*.pem", "**/*.key", "**/id_rsa", "**/id_ed25519", "**/.npmrc", "**/.netrc"];

/**
 * What other programs run or trust by themselves, later and outside the
 * sandbox. These are the ones I know of. package.json isn't here, because
 * changing it is normal work.
 */
export const RUNS_ELSEWHERE = [
  ".vscode", ".idea", ".zed", ".claude", ".cursor", ".devcontainer", ".mcp.json", ".exrc", ".nvim.lua",
  ".husky", ".githooks", ".pre-commit-config.yaml", "lefthook.yml", ".lefthook.yml", ".gitmodules", ".gitconfig",
  ".npmrc", ".yarnrc", ".yarnrc.yml", ".pnpmfile.cjs", ".pnpmfile.mjs", "bunfig.toml",
  ".envrc", ".bashrc", ".bash_profile", ".zshrc", ".zshenv", ".zprofile", ".profile",
];

const names = (root: string, real: string) => relative(root, real).split(sep).map(plainName);

/** Relay's own settings and git's insides: no tool may write there, with or without permission. */
export const isProtected = (root: string, real: string): boolean => names(root, real).some((name) => name === ".relay" || name === ".git");

export const runsElsewhere = (root: string, real: string): boolean => names(root, real).some((name) => RUNS_ELSEWHERE.includes(name));

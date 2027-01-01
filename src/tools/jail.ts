import { relative, sep } from "node:path";
import { plainName } from "./inside.js";

/** The same files as isPrivate, for the sandbox. */
export const PRIVATE_GLOBS = ["**/.env", "**/.env.*", "**/*.pem", "**/*.key", "**/id_rsa", "**/id_ed25519", "**/.npmrc", "**/.netrc"];

/** What other programs run or trust by themselves, later and outside the sandbox. */
export const RUNS_ELSEWHERE = [
  ".vscode", ".idea", ".claude", ".cursor", ".husky", ".devcontainer",
  ".envrc", ".mcp.json", ".gitmodules", ".gitconfig", ".bashrc", ".zshrc", ".profile",
];

const names = (root: string, real: string) => relative(root, real).split(sep).map(plainName);

/** Relay's own settings and git's insides: no tool may write there, with or without permission. */
export const isProtected = (root: string, real: string): boolean => names(root, real).some((name) => name === ".relay" || name === ".git");

export const runsElsewhere = (root: string, real: string): boolean => names(root, real).some((name) => RUNS_ELSEWHERE.includes(name));

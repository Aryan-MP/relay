import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";

const BASIC = ["HOME", "LANG", "LC_ALL", "LC_CTYPE", "LOGNAME", "PATH", "SHELL", "TERM", "TMPDIR", "TZ", "USER"];

/** A short list of harmless variables. Everything else, the API key first of all, stays with Relay. */
export function cleanEnv(extra: string[] = [], env = process.env): Record<string, string> {
  const clean = Object.fromEntries([...BASIC, ...extra].flatMap((name) => (env[name] === undefined ? [] : [[name, env[name]!]])));
  // "." or "node_modules/.bin" in PATH would let the project decide what "git" is.
  if (clean.PATH) clean.PATH = clean.PATH.split(delimiter).filter((p) => p.startsWith("/")).join(delimiter);
  return clean;
}

/** PATH without links and missing folders, so that it still works when the home folder is closed. */
export function realPath(path = process.env.PATH ?? ""): string[] {
  return [...new Set(path.split(delimiter).filter((p) => p.startsWith("/") && existsSync(p)).map((p) => realpathSync(p)))];
}

/** What a tool installed in the home folder needs to run: its bin folder and the libraries next to it. */
export function toolFolders(path = realPath(), home = realpathSync(homedir())): string[] {
  return path
    .filter((p) => p.startsWith(home + "/"))
    .flatMap((p) => (basename(p) === "bin" && dirname(p) !== home ? [p, ...["lib", "libexec", "include"].map((d) => join(dirname(p), d))] : [p]))
    .filter((p) => existsSync(p));
}

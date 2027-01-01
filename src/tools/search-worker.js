// Runs in its own thread. A regular expression from a model can take forever
// ("catastrophic backtracking"), and only a thread can be stopped halfway.
import { globSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parentPort, workerData } from "node:worker_threads";

const SKIP = new Set(["node_modules", ".git"]);
const MAX_MATCHES = 50;
const MAX_LINE = 300;
const MAX_FILE = 5 * 1024 * 1024;

const { root, glob, files, pattern } = workerData;

/** @returns {string[]} */
function find() {
  return globSync(glob, { cwd: root, exclude: (name) => SKIP.has(name) }).sort();
}

/** @returns {string[]} */
function grep() {
  const regex = new RegExp(pattern);
  const found = [];
  for (const file of files) {
    let text;
    try {
      const path = join(root, file);
      const info = statSync(path);
      if (!info.isFile() || info.size > MAX_FILE) continue;
      text = readFileSync(path, "utf-8");
    } catch {
      continue;
    }
    if (text.slice(0, 8000).includes("\0")) continue;
    for (const [i, line] of text.split("\n").entries()) {
      if (!regex.test(line)) continue;
      if (found.length === MAX_MATCHES) return [...found, `[more than ${MAX_MATCHES} matches; search for something more exact]`];
      found.push(`${file}:${i + 1}: ${line.trim().slice(0, MAX_LINE)}`);
    }
  }
  return found;
}

parentPort?.postMessage(files ? grep() : find());

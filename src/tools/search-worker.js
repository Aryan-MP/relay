// Runs in its own thread. A regular expression from a model can take forever
// ("catastrophic backtracking"), and only a thread can be stopped halfway.
import { closeSync, constants, globSync, readFileSync } from "node:fs";
import { parentPort, workerData } from "node:worker_threads";
import { isPrivate, openInside } from "./inside.js";

const SKIP = new Set(["node_modules", ".git"]);
const MAX_MATCHES = 50;
const MAX_LINE = 300;
const MAX_FILE = 50 * 1024 * 1024;

const { root, glob, files, pattern } = workerData;

/** @returns {string[]} */
function find() {
  return globSync(glob, { cwd: root, exclude: (name) => SKIP.has(name) }).sort();
}

/** @returns {string[]} */
function grep() {
  const regex = new RegExp(pattern);
  const found = [];
  const skipped = [];
  for (const file of files) {
    let text;
    try {
      const { fd, real, size } = openInside(root, file, constants.O_RDONLY);
      try {
        if (isPrivate(real)) continue;
        if (size > MAX_FILE) {
          skipped.push(file);
          continue;
        }
        text = readFileSync(fd, "utf-8");
      } finally {
        closeSync(fd);
      }
    } catch {
      continue; // a folder, or a file that is gone by now
    }
    if (text.slice(0, 8000).includes("\0")) continue;
    for (const [i, line] of text.split("\n").entries()) {
      if (!regex.test(line)) continue;
      if (found.length === MAX_MATCHES) return [...found, `[more than ${MAX_MATCHES} matches; search for something more exact]`];
      found.push(`${file}:${i + 1}: ${line.trim().slice(0, MAX_LINE)}`);
    }
  }
  if (skipped.length) found.push(`[not searched, too large: ${skipped.slice(0, 5).join(", ")}]`);
  return found;
}

parentPort?.postMessage(files ? grep() : find());

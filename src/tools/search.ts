import { Worker } from "node:worker_threads";
import { isInJail, isPrivate } from "./jail.js";
import { ToolError, type Tool, type ToolContext } from "./types.js";

const TIMEOUT_MS = 10_000;

function work(data: object, signal: AbortSignal, timeoutMs = TIMEOUT_MS): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./search-worker.js", import.meta.url), { workerData: data, execArgv: [] });
    const end = (finish: () => void) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      void worker.terminate();
      finish();
    };
    const cancel = () => end(() => reject(new ToolError("cancelled")));
    const timer = setTimeout(
      () => end(() => reject(new ToolError(`the search took longer than ${timeoutMs / 1000} seconds and was stopped. Use a simpler pattern or fewer files.`))),
      timeoutMs,
    );
    signal.addEventListener("abort", cancel);
    worker.once("message", (found: string[]) => end(() => resolve(found)));
    worker.once("error", (err) => end(() => reject(new ToolError(err instanceof Error ? err.message : String(err)))));
  });
}

// A pattern isn't a plain path: an absolute path can hide in braces, and links
// only show up in the matches. So every match goes through the jail.
async function filesMatching(glob: string, { root, signal }: ToolContext): Promise<string[]> {
  return (await work({ root, glob }, signal)).filter(
    // Old conversations would only confuse the model.
    (path) => !path.startsWith(".relay/sessions") && isInJail(root, path),
  );
}

export const globTool: Tool = {
  name: "glob_files",
  description: "Lists files and folders that match a pattern such as src/**/*.ts. Skips node_modules and .git.",
  parameters: {
    type: "object",
    properties: { pattern: { type: "string", description: "Pattern, relative to the project." } },
    required: ["pattern"],
    additionalProperties: false,
  },
  strict: true,
  access: () => ({ kind: "free" }),
  async execute({ pattern }, context) {
    return (await filesMatching(pattern, context)).join("\n") || "(no matches)";
  },
};

export const grepTool: Tool = {
  name: "grep_files",
  description: "Searches files for a JavaScript regular expression. Returns matching lines as file:line: text. Skips files that may hold secrets.",
  parameters: {
    type: "object",
    properties: {
      pattern: { type: "string", description: "Regular expression." },
      glob: { type: "string", description: "Files to search, such as src/**/*.ts or **/*." },
    },
    required: ["pattern", "glob"],
    additionalProperties: false,
  },
  strict: true,
  access: () => ({ kind: "free" }),
  async execute({ pattern, glob }, context) {
    const files = (await filesMatching(glob, context)).filter((path) => !isPrivate(path));
    return (await work({ root: context.root, files, pattern }, context.signal)).join("\n") || `(no matches in ${files.length} files)`;
  },
};

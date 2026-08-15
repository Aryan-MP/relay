import { globSync } from "node:fs";
import type { ToolDef } from "./types.js";

export const globTool: ToolDef = {
  name: "glob_files",
  description: "Finds files matching a glob pattern (e.g. 'src/**/*.ts'), relative to the project root.",
  parameters: {
    type: "object",
    properties: {
      pattern: { type: "string", description: "Glob pattern to match." },
    },
    required: ["pattern"],
    additionalProperties: false,
  },
  strict: true,
  readOnly: true,
  execute({ pattern }: { pattern: string }) {
    // Simpler guard than the path jail used by read/write/edit: glob patterns
    // aren't plain paths, so we just reject "..", rather than resolving and
    // prefix-checking every match.
    if (pattern.includes("..")) throw new Error(`pattern escapes project root: "${pattern}"`);
    const matches = [...globSync(pattern, { exclude: (p: string) => p.includes("node_modules") })];
    return matches.length ? matches.join("\n") : "(no matches)";
  },
};

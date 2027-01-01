import { globSync } from "node:fs";
import type { ToolDef } from "./types.js";
import { isInJail } from "./jail.js";

// A pattern is not a plain path: absolute paths can hide in braces and
// symlinks only show up in the matches. So ".." is rejected up front, and
// every match goes through the same jail as read/write/edit.
export function globInJail(pattern: string): string[] {
  if (pattern.includes("..")) throw new Error(`pattern escapes project root: "${pattern}"`);
  return [...globSync(pattern, { exclude: (p: string) => p.includes("node_modules") })].filter(isInJail);
}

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
    const matches = globInJail(pattern);
    return matches.length ? matches.join("\n") : "(no matches)";
  },
};

import { readFileSync } from "node:fs";
import type { ToolDef } from "./types.js";
import { globInJail } from "./glob.js";

const MAX_MATCHES = 50;

export const grepTool: ToolDef = {
  name: "grep_files",
  description:
    "Searches for a regular expression across files matching a glob, returns matching lines as 'file:line: content'.",
  parameters: {
    type: "object",
    properties: {
      pattern: { type: "string", description: "Regular expression to search for." },
      glob: { type: "string", description: "Glob of files to search within. Defaults to '**/*.ts'." },
    },
    required: ["pattern", "glob"],
    additionalProperties: false,
  },
  strict: true,
  readOnly: true,
  execute({ pattern, glob }: { pattern: string; glob?: string }) {
    const files = globInJail(glob || "**/*.ts");
    const regex = new RegExp(pattern);
    const results: string[] = [];

    for (const file of files) {
      let content: string;
      try {
        content = readFileSync(file, "utf-8");
      } catch {
        continue;
      }
      content.split("\n").forEach((line, i) => {
        if (results.length < MAX_MATCHES && regex.test(line)) {
          results.push(`${file}:${i + 1}: ${line.trim()}`);
        }
      });
      if (results.length >= MAX_MATCHES) break;
    }

    return results.length ? results.join("\n") : "(no matches)";
  },
};

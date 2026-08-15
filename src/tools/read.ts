import { readFileSync } from "node:fs";
import type { ToolDef } from "./types.js";
import { resolveInJail } from "./jail.js";

export const readFileTool: ToolDef = {
  name: "read_file",
  description: "Reads a file from disk and returns its contents with line numbers.",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "Path to the file, relative to the project root." },
    },
    required: ["path"],
    additionalProperties: false,
  },
  strict: true,
  readOnly: true,
  execute({ path }: { path: string }) {
    const content = readFileSync(resolveInJail(path), "utf-8");
    return content
      .split("\n")
      .map((line, i) => `${i + 1}\t${line}`)
      .join("\n");
  },
};

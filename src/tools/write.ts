import { writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { ToolDef } from "./types.js";
import { resolveInJail } from "./jail.js";

export const writeFileTool: ToolDef = {
  name: "write_file",
  description: "Creates a file or completely overwrites it with new content.",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "Path to the file to write." },
      content: { type: "string", description: "The full content to write to the file." },
    },
    required: ["path", "content"],
    additionalProperties: false,
  },
  strict: true,
  execute({ path, content }: { path: string; content: string }) {
    const resolved = resolveInJail(path);
    mkdirSync(dirname(resolved), { recursive: true });
    writeFileSync(resolved, content, "utf-8");
    return `wrote ${content.split("\n").length} lines to ${path}`;
  },
};

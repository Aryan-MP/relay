import { readFileSync, writeFileSync } from "node:fs";
import type { ToolDef } from "./types.js";
import { resolveInJail } from "./jail.js";

export const editFileTool: ToolDef = {
  name: "edit_file",
  description:
    "Replaces one exact occurrence of old_string with new_string in a file. Fails if old_string is not found, or is not unique.",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "Path to the file to edit." },
      old_string: { type: "string", description: "Exact text to find. Must appear exactly once in the file." },
      new_string: { type: "string", description: "Text to replace it with." },
    },
    required: ["path", "old_string", "new_string"],
    additionalProperties: false,
  },
  strict: true,
  execute({ path, old_string, new_string }: { path: string; old_string: string; new_string: string }) {
    if (old_string === "") return "error: old_string is empty";
    const resolved = resolveInJail(path);
    const content = readFileSync(resolved, "utf-8");
    const occurrences = content.split(old_string).length - 1;
    if (occurrences === 0) return `error: old_string not found in ${path}`;
    if (occurrences > 1) return `error: old_string appears ${occurrences} times in ${path}, must be unique`;
    // A function, because a plain string would expand "$&" and friends.
    writeFileSync(resolved, content.replace(old_string, () => new_string), "utf-8");
    return `edited ${path}`;
  },
};

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { isPrivate, isProtected, resolveInJail, runsElsewhere } from "./jail.js";
import { ToolError, type Access, type Tool, type ToolContext } from "./types.js";

function writeAccess({ path }: { path: string }, { root }: ToolContext): Access {
  const real = resolveInJail(root, path);
  if (isPrivate(real)) return { kind: "ask", why: "this file may hold secrets", everyTime: true };
  if (runsElsewhere(root, real)) return { kind: "ask", why: "another program runs or trusts this file, outside the sandbox", everyTime: true };
  return { kind: "edit" };
}

function writable(root: string, path: string): string {
  const real = resolveInJail(root, path);
  if (isProtected(root, real)) throw new ToolError(`${path} is protected: Relay's tools don't write to .relay or .git`);
  return real;
}

export const writeFileTool: Tool = {
  name: "write_file",
  description: "Creates a file, or replaces everything in it. To change a part of a file, use edit_file.",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "Path to the file, relative to the project." },
      content: { type: "string", description: "The full new content." },
    },
    required: ["path", "content"],
    additionalProperties: false,
  },
  strict: true,
  access: writeAccess,
  execute({ path, content }, { root }) {
    const real = writable(root, path);
    const existed = existsSync(real);
    mkdirSync(dirname(real), { recursive: true });
    writeFileSync(real, content);
    return `${existed ? "replaced" : "created"} ${path} (${content.length} characters)`;
  },
};

export const editFileTool: Tool = {
  name: "edit_file",
  description: "Replaces one piece of text in a file. Fails if old_string isn't there, or is there more than once.",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "Path to the file, relative to the project." },
      old_string: { type: "string", description: "The exact text to replace, without line numbers." },
      new_string: { type: "string", description: "The new text." },
    },
    required: ["path", "old_string", "new_string"],
    additionalProperties: false,
  },
  strict: true,
  access: writeAccess,
  execute({ path, old_string, new_string }, { root }) {
    if (old_string === "") throw new ToolError("old_string is empty");
    const real = writable(root, path);
    const content = readFileSync(real, "utf-8");
    const count = content.split(old_string).length - 1;
    if (count === 0) throw new ToolError(`old_string is not in ${path}`);
    if (count > 1) throw new ToolError(`old_string is ${count} times in ${path}. Add lines around it until it is unique.`);
    // A function, because a plain string would expand "$&" and friends.
    writeFileSync(real, content.replace(old_string, () => new_string));
    return `edited ${path}`;
  },
};

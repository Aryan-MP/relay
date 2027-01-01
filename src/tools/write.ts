import { closeSync, constants, ftruncateSync, mkdirSync, readFileSync, writeSync } from "node:fs";
import { dirname } from "node:path";
import { isPrivate, openInside, resolveInside } from "./inside.js";
import { isProtected, runsElsewhere } from "./jail.js";
import { ToolError, type Access, type Tool, type ToolContext } from "./types.js";

function writeAccess({ path }: { path: string }, { root }: ToolContext): Access {
  const real = resolveInside(root, path);
  if (isPrivate(real) || isPrivate(path)) return { kind: "ask", why: "this file may hold secrets", everyTime: true };
  if (runsElsewhere(root, real)) return { kind: "ask", why: "another program runs or trusts this file, outside the sandbox", everyTime: true };
  return { kind: "edit" };
}

/** Opens the file, checks where it really is, and only then lets `change` see or replace its text. */
function rewrite(path: string, create: boolean, { root, approved }: ToolContext, change: (old: string) => string): void {
  const expected = resolveInside(root, path);
  if (isProtected(root, expected)) throw new ToolError(`${path} is protected: Relay's tools don't write to .relay or .git`);
  if (create) mkdirSync(dirname(expected), { recursive: true });
  const { fd, real } = openInside(root, path, constants.O_RDWR | (create ? constants.O_CREAT : 0));
  try {
    const special = isProtected(root, real) || ((isPrivate(real) || runsElsewhere(root, real)) && !approved);
    if (special) throw new ToolError(`${path} changed since it was checked`);
    const text = Buffer.from(change(readFileSync(fd, "utf-8")));
    ftruncateSync(fd);
    for (let at = 0; at < text.length; ) at += writeSync(fd, text, at, text.length - at, at);
  } finally {
    closeSync(fd);
  }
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
  execute({ path, content }, context) {
    rewrite(path, true, context, () => content);
    return `wrote ${path} (${content.length} characters)`;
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
  execute({ path, old_string, new_string }, context) {
    if (old_string === "") throw new ToolError("old_string is empty");
    rewrite(path, false, context, (content) => {
      const count = content.split(old_string).length - 1;
      if (count === 0) throw new ToolError(`old_string is not in ${path}`);
      if (count > 1) throw new ToolError(`old_string is ${count} times in ${path}. Add lines around it until it is unique.`);
      // A function, because a plain string would expand "$&" and friends.
      return content.replace(old_string, () => new_string);
    });
    return `edited ${path}`;
  },
};

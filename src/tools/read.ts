import { closeSync, constants, readFileSync } from "node:fs";
import { isPrivate, openInside, resolveInside } from "./inside.js";
import { place } from "./limit.js";
import { ToolError, type Tool } from "./types.js";

const MAX_FILE = 50 * 1024 * 1024;
const MAX_LINE = 2_000;

export const readFileTool: Tool = {
  name: "read_file",
  description: "Reads a text file with line numbers. A long file comes in parts: the answer says which line to go on from.",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "Path to the file, relative to the project." },
      offset: { type: ["integer", "null"], description: "First line to read, from 1. Null for the start." },
      limit: { type: ["integer", "null"], description: "How many lines to read. Null for as many as fit." },
    },
    required: ["path", "offset", "limit"],
    additionalProperties: false,
  },
  strict: true,
  access: ({ path }, context) => {
    const at = place(path, context);
    // Both names count: a link called notes.txt can lead to .env.
    return isPrivate(path) || isPrivate(resolveInside(at.base, at.path))
      ? { kind: "ask", why: "this file may hold secrets, and the model provider will see them", everyTime: true }
      : { kind: "free" };
  },
  execute({ path, offset, limit }, context) {
    const at = place(path, context);
    const { fd, real, size: bytesIn } = openInside(at.base, at.path, constants.O_RDONLY);
    let bytes: Buffer;
    try {
      if (isPrivate(real) && !context.approved) throw new ToolError(`${path} changed since it was checked`);
      if (bytesIn > MAX_FILE) throw new ToolError(`${path} is ${bytesIn} bytes, too large to read. Use a command such as head, tail or grep.`);
      bytes = readFileSync(fd);
    } finally {
      closeSync(fd);
    }
    if (bytes.subarray(0, 8_000).includes(0)) throw new ToolError(`${path} is not a text file (${bytesIn} bytes)`);

    const lines = bytes.toString("utf-8").split("\n");
    if (lines.at(-1) === "") lines.pop();
    if (!lines.length) return "(empty file)";
    const start = Math.max(1, offset ?? 1);
    if (start > lines.length) throw new ToolError(`${path} has only ${lines.length} lines`);

    const shown: string[] = [];
    let size = 0;
    for (let n = start; n <= lines.length && shown.length < (limit ?? Infinity); n++) {
      const text = lines[n - 1]!;
      // Always at least one line, or reading on would never get further.
      const line = `${n}\t${text.length > MAX_LINE ? `${text.slice(0, MAX_LINE)} [line cut, ${text.length} characters]` : text}`;
      if ((size += line.length + 1) > context.maxOutput - 200 && shown.length) break;
      shown.push(line);
    }
    const last = start + shown.length - 1;
    if (last < lines.length) shown.push(`[lines ${start} to ${last} of ${lines.length}; go on with offset ${last + 1}]`);
    return shown.join("\n");
  },
};

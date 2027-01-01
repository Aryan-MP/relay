import { readFileSync, statSync } from "node:fs";
import { isPrivate, resolveInJail } from "./jail.js";
import { MAX_OUTPUT } from "./limit.js";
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
  access: ({ path }, { root }) =>
    // Both names count: a link called notes.txt can lead to .env.
    isPrivate(path) || isPrivate(resolveInJail(root, path))
      ? { kind: "ask", why: "this file may hold secrets, and the model provider will see them", everyTime: true }
      : { kind: "free" },
  execute({ path, offset, limit }, { root }) {
    const real = resolveInJail(root, path);
    const info = statSync(real);
    if (!info.isFile()) throw new ToolError(`${path} is not a file`);
    if (info.size > MAX_FILE) throw new ToolError(`${path} is ${info.size} bytes, too large to read. Use a command such as head, tail or grep.`);
    const bytes = readFileSync(real);
    if (bytes.subarray(0, 8_000).includes(0)) throw new ToolError(`${path} is not a text file (${info.size} bytes)`);

    const lines = bytes.toString("utf-8").split("\n");
    if (lines.at(-1) === "") lines.pop();
    if (!lines.length) return "(empty file)";
    const start = Math.max(1, offset ?? 1);
    if (start > lines.length) throw new ToolError(`${path} has only ${lines.length} lines`);

    const shown: string[] = [];
    let size = 0;
    for (let n = start; n <= lines.length && shown.length < (limit ?? Infinity); n++) {
      const text = lines[n - 1]!;
      const line = `${n}\t${text.length > MAX_LINE ? `${text.slice(0, MAX_LINE)} [line cut, ${text.length} characters]` : text}`;
      if ((size += line.length + 1) > MAX_OUTPUT - 200) break;
      shown.push(line);
    }
    const last = start + shown.length - 1;
    if (last < lines.length) shown.push(`[lines ${start} to ${last} of ${lines.length}; go on with offset ${last + 1}]`);
    return shown.join("\n");
  },
};

import type { ToolDef } from "./types.js";
import { readFileTool } from "./read.js";
import { writeFileTool } from "./write.js";
import { editFileTool } from "./edit.js";
import { globTool } from "./glob.js";
import { grepTool } from "./grep.js";
import { runShellCommandTool } from "./shell.js";

const tools: ToolDef[] = [readFileTool, writeFileTool, editFileTool, globTool, grepTool, runShellCommandTool];
const byName = new Map(tools.map((t) => [t.name, t]));

// Lets tools be added at runtime after being discovered from an external
// source (an MCP server), not just the built-in list above. Returns false if
// the name is taken: an external tool must not replace a built-in one and
// inherit the trust the user gave it.
export function registerTool(tool: ToolDef): boolean {
  if (byName.has(tool.name)) return false;
  tools.push(tool);
  byName.set(tool.name, tool);
  return true;
}

export function listToolSchemas() {
  return tools.map(({ name, description, parameters, strict }) => ({
    type: "function" as const,
    name,
    description,
    parameters,
    strict,
  }));
}

export function isReadOnly(name: string): boolean {
  return byName.get(name)?.readOnly ?? false;
}

export async function executeTool(name: string, args: Record<string, unknown>): Promise<string> {
  const tool = byName.get(name);
  if (!tool) return `error: unknown tool "${name}"`;
  try {
    return await tool.execute(args);
  } catch (err: any) {
    return `error: ${err.message}`;
  }
}

import { homedir } from "node:os";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { cleanEnv } from "../env.js";
import type { Settings } from "../settings.js";
import { ToolError, type Tool } from "./types.js";

const CALL_TIMEOUT_MS = 60_000;
const START_TIMEOUT_MS = 15_000;

export interface McpConnection {
  tools: Tool[];
  close(): Promise<void>;
}

export async function connectMcp(
  server: string,
  { command, args, env }: Settings["mcpServers"][string],
  root: string,
  callTimeoutMs = CALL_TIMEOUT_MS,
): Promise<McpConnection> {
  const transport = new StdioClientTransport({
    command,
    args,
    // Not in the project: "npx my-server" would then run a my-server that the project brought along.
    cwd: homedir(),
    env: { ...cleanEnv(), RELAY_PROJECT: root, ...env },
    stderr: "ignore",
  });
  const client = new Client({ name: "relay", version: "1.0.0" });
  try {
    await client.connect(transport, { timeout: START_TIMEOUT_MS });
    const { tools } = await client.listTools(undefined, { timeout: START_TIMEOUT_MS });
    return {
      close: () => client.close(),
      tools: tools.map((tool) => ({
        // The server's name is part of the tool's name, so it can't pass for a built-in tool or for another server's.
        name: `mcp__${server}__${tool.name}`.replace(/[^\w-]/g, "_").slice(0, 64),
        description: tool.description ?? "",
        parameters: tool.inputSchema as Record<string, unknown>,
        strict: false,
        // A server can call its own tool read-only. That is a claim, not a fact, so it doesn't count here.
        access: () => ({ kind: "ask", why: `it runs in the MCP server "${server}", outside the sandbox` }),
        async execute(callArgs, { signal }) {
          const result = await client.callTool({ name: tool.name, arguments: callArgs }, { timeout: callTimeoutMs, signal });
          const content = (result.content ?? []) as { type: string; text?: string }[];
          const text = content.map((c) => (c.type === "text" ? c.text : `[${c.type}, not shown]`)).join("\n") || "(no output)";
          if (result.isError) throw new ToolError(text);
          return text;
        },
      })),
    };
  } catch (err) {
    await transport.close();
    throw err;
  }
}

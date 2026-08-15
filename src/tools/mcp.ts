import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { ToolDef } from "./types.js";

export interface McpConnection {
  tools: ToolDef[];
  // The stdio transport spawns a real child process for the server. Nothing
  // kills it automatically — without calling this, the harness process
  // never exits, because Node keeps the event loop alive as long as that
  // child's stdio pipes are open.
  close(): Promise<void>;
}

export async function loadMcpTools(command: string, args: string[]): Promise<McpConnection> {
  const transport = new StdioClientTransport({ command, args });
  const client = new Client({ name: "harness", version: "1.0.0" });
  await client.connect(transport);

  const { tools: mcpTools } = await client.listTools();

  const tools = mcpTools.map(
    (tool): ToolDef => ({
      name: tool.name,
      description: tool.description ?? "",
      parameters: (tool.inputSchema as Record<string, unknown>) ?? { type: "object", properties: {} },
      strict: false,
      // The spec exposes annotations.readOnlyHint, but the spec itself also
      // warns clients not to make security decisions based on
      // server-reported annotations — a malicious/buggy server could claim
      // readOnlyHint on a destructive tool. So every MCP tool goes through
      // the same permission gate as our own mutating tools, hint or not.
      readOnly: false,
      async execute(callArgs: any) {
        const result = await client.callTool({ name: tool.name, arguments: callArgs });
        const content = (result.content as any[]) ?? [];
        return content.map((c) => (c.type === "text" ? c.text : JSON.stringify(c))).join("\n") || "(no output)";
      },
    }),
  );

  return { tools, close: () => client.close() };
}

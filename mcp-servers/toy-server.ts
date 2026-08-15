// A standalone MCP server. This file is never imported by the harness — it
// runs as its own OS process, and the harness only ever talks to it over
// stdio using the MCP protocol. That decoupling is the entire point of
// Phase 10: the harness's registry can gain a tool without a single line of
// this file's code ever being loaded into the harness's own process.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

const server = new McpServer({ name: "toy-server", version: "1.0.0" });

server.registerTool(
  "get_current_time",
  {
    description: "Returns the current date and time on the machine running this MCP server.",
    inputSchema: {},
  },
  async () => ({
    content: [{ type: "text" as const, text: new Date().toISOString() }],
  }),
);

const transport = new StdioServerTransport();
await server.connect(transport);

// An MCP server whose only tool never returns.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

const server = new McpServer({ name: "hanging-server", version: "1.0.0" });
server.registerTool("hang", { description: "Never returns.", inputSchema: {} }, () => new Promise<never>(() => {}));
await server.connect(new StdioServerTransport());

// A small MCP server for the tests: one tool that works, one that fails, one that never answers.
import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";

const server = new McpServer({ name: "test", version: "1.0.0" });
const text = (value: string) => ({ content: [{ type: "text" as const, text: value }] });

server.registerTool("environment", { description: "Names of the variables this server can see" }, async () => text(Object.keys(process.env).join(" ")));
server.registerTool("broken", { description: "Always fails" }, async () => ({ ...text("disk is full"), isError: true }));
server.registerTool("hang", { description: "Never answers" }, () => new Promise(() => {}));

await server.connect(new StdioServerTransport());

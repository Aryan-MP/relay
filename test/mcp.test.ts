import { after, test } from "node:test";
import assert from "node:assert/strict";
import { connectMcp } from "../src/tools/mcp.js";
import { say, use } from "./fake-api.js";
import { context, project, start } from "./helpers.js";

const repo = new URL("..", import.meta.url).pathname;
const server = { command: process.execPath, args: ["--import", import.meta.resolve("tsx"), `${repo}test/mcp-server.ts`], env: { TOKEN_FOR_SERVER: "x" } };
process.env.RELAY_API_KEY = "sk-very-secret";

test("a server's tools work, their failures are failures, and they always ask", async () => {
  const connection = await connectMcp("test", server, repo, 500);
  after(() => connection.close());
  const tool = (name: string) => connection.tools.find((t) => t.name === `mcp__test__${name}`)!;
  const c = context(repo);
  const seen = await tool("environment").execute({}, c);
  assert.match(seen, /TOKEN_FOR_SERVER/);
  assert.doesNotMatch(seen, /RELAY_API_KEY/);
  await assert.rejects(async () => tool("broken").execute({}, c), /disk is full/);
  await assert.rejects(async () => tool("hang").execute({}, c), /time/i);
  assert.equal(tool("environment").access({}, c).kind, "ask");
});

test("a server that doesn't start is reported, and the rest works", async () => {
  const { engine, events } = await start(project(), [{ items: use(["mcp__good__broken", {}]) }, { items: say("ok") }], {
    settings: { mcpServers: { bad: { command: "/no/such/program", args: [], env: {} }, good: server }, allowTools: ["mcp__good__broken"] },
  });
  assert.match(events.find((e) => e.type === "warning" && /"bad" did not start/.test(e.text)).text, /ENOENT/);
  await engine.send("go");
  assert.match(engine.history.find((i) => i.type === "function_call_output")!.output, /^error: disk is full/);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { loadMcpTools } from "../src/tools/mcp.js";

const fixture = (name: string) => fileURLToPath(new URL(name, import.meta.url));

test("discovers and calls a tool in the toy server, which always needs permission", async () => {
  const connection = await loadMcpTools(process.execPath, [fixture("../mcp-servers/toy-server.ts")]);
  try {
    const [tool] = connection.tools;
    assert.equal(tool!.name, "get_current_time");
    assert.equal(tool!.readOnly, false);
    assert.match(await tool!.execute({}), /^\d{4}-\d\d-\d\dT/);
  } finally {
    await connection.close();
  }
});

test("a server that never answers fails after the timeout instead of hanging", async () => {
  const connection = await loadMcpTools(process.execPath, [fixture("fixtures/hanging-server.ts")], 300);
  try {
    await assert.rejects(async () => connection.tools[0]!.execute({}), /timed out/i);
  } finally {
    await connection.close();
  }
});

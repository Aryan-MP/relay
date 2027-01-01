// Drives the real Engine and the real OpenAI client against a local HTTP
// server that replays scripted Responses API streams. No key, no network.
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { useTempProject } from "./helpers.js";
import { Engine, type EngineHooks } from "../src/engine.js";

useTempProject();

type Reply = { output: any[]; tokens?: number } | { status: number };
let replies: Reply[] = [];
let requests: any[] = [];

const message = (text: string) => ({
  type: "message", id: "msg", role: "assistant", status: "completed",
  content: [{ type: "output_text", text, annotations: [] }],
});
const toolCall = (id: string, name: string, args: unknown) => ({
  type: "function_call", id: `fc_${id}`, call_id: id, name, status: "completed",
  arguments: typeof args === "string" ? args : JSON.stringify(args),
});

const api = createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    const request = JSON.parse(body);
    requests.push(request);
    const reply = replies.shift() ?? { status: 400 };
    if ("status" in reply) {
      res.writeHead(reply.status, { "content-type": "application/json" });
      return res.end(JSON.stringify({ error: { message: "scripted failure" } }));
    }
    const input = reply.tokens ?? 10;
    const response = {
      id: "resp", object: "response", status: "completed", model: "fake", output: reply.output,
      usage: { input_tokens: input, output_tokens: 1, total_tokens: input + 1 },
    };
    if (!request.stream) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify(response));
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    const send = (event: any) => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    send({ type: "response.created", sequence_number: 0, response: { ...response, status: "in_progress", output: [] } });
    reply.output.forEach((item, i) => {
      send({ type: "response.output_item.added", sequence_number: i + 1, output_index: i, item });
      send({ type: "response.output_item.done", sequence_number: i + 1, output_index: i, item });
    });
    send({ type: "response.completed", sequence_number: 99, response });
    res.end();
  });
});

before(async () => {
  await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
  process.env.FOUNDRY_ENDPOINT = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
  process.env.FOUNDRY_API_KEY = "test";
  process.env.FOUNDRY_DEPLOYMENT = "fake";
});
after(() => api.close());
beforeEach(() => {
  replies = [];
  requests = [];
});

const hooks: EngineHooks = {
  onTextDelta() {}, onToolCallStart() {}, onToolResult() {}, onToolDenied() {}, onUsage() {}, onCompaction() {},
};
const no = async () => "n";
const outputs = (engine: Engine) =>
  (engine.history as any[]).filter((i) => i.type === "function_call_output").map((i) => i.output);

test("a denied write changes nothing and the model is told", async () => {
  const engine = new Engine(false);
  replies = [{ output: [toolCall("1", "write_file", { path: "x.txt", content: "x" })] }, { output: [message("ok")] }];
  await engine.sendMessage("write", no, hooks);
  assert.equal(existsSync("x.txt"), false);
  assert.deepEqual(outputs(engine), ["error: permission denied by user"]);
  assert.match(JSON.stringify(requests[1].input), /permission denied by user/);
});

test("malformed tool arguments go back to the model as an error", async () => {
  const engine = new Engine(false);
  replies = [{ output: [toolCall("1", "read_file", '{"path": ')] }, { output: [message("sorry")] }];
  await engine.sendMessage("read", no, hooks);
  assert.match(outputs(engine)[0], /^error: .*not valid JSON/);
  assert.equal(requests.length, 2);
});

test("when the API fails after a tool ran, the finished work is on disk and the session goes on", async () => {
  writeFileSync("notes.txt", "remember me");
  const engine = new Engine(false);
  replies = [{ output: [toolCall("1", "read_file", { path: "notes.txt" })] }, { status: 400 }];
  await assert.rejects(engine.sendMessage("read", no, hooks));

  const resumed = new Engine(true);
  assert.equal(resumed.session.id, engine.session.id);
  assert.match(outputs(resumed)[0], /remember me/);
  replies = [{ output: [message("back")] }];
  await resumed.sendMessage("continue", no, hooks);
  assert.match(JSON.stringify(requests.at(-1).input), /remember me/);
});

test("compaction keeps the original items in the session file", async () => {
  const engine = new Engine(false);
  for (const text of ["first-question", "second", "third"]) {
    replies.push({ output: [message(`answer to ${text}`)], tokens: text === "third" ? 5000 : 10 });
    await engine.sendMessage(text, no, hooks);
  }
  replies = [{ output: [message("SUMMARY")] }, { output: [message("fourth answer")] }];
  await engine.sendMessage("fourth", no, hooks);
  assert.doesNotMatch(JSON.stringify(engine.history), /first-question/);
  assert.match(JSON.stringify(engine.history), /SUMMARY/);
  assert.match(readFileSync(`.harness/sessions/${engine.session.id}.json`, "utf-8"), /first-question/);
});

test("starts its own MCP server from any working directory", async () => {
  const engine = new Engine(false);
  assert.deepEqual(await engine.init(), ["get_current_time"]);
  await engine.shutdown();
});

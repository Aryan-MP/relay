import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { traceTo } from "../src/trace.js";
import { FakeApi, say, use, type Reply } from "./fake-api.js";
import { project } from "./helpers.js";

const main = new URL("../src/main.ts", import.meta.url).pathname;
const tsx = import.meta.resolve("tsx");

async function relay(root: string, args: string[], script: Reply[] = [], env: Record<string, string> = {}) {
  const api = new FakeApi(() => script.shift() ?? { status: 400, message: "the script is over" });
  const url = await api.start();
  after(() => api.stop());
  const child = spawn(process.execPath, ["--import", tsx, main, ...args], {
    cwd: root,
    env: { PATH: process.env.PATH, HOME: project(), RELAY_API_KEY: "sk-very-secret", RELAY_MODEL: "fake", RELAY_BASE_URL: url, ...env },
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (d) => (stdout += d));
  child.stderr.on("data", (d) => (stderr += d));
  child.stdin.end();
  const code = await new Promise((resolve) => child.once("close", resolve));
  return { code, stdout, stderr, api };
}

test("run prints only the answer on stdout, and the trace holds no contents", async () => {
  const root = project({ "a.txt": "file-content" });
  const { code, stdout, stderr } = await relay(root, ["run", "what is in a.txt?", "--trace", "t.jsonl"], [
    { items: use(["read_file", { path: "a.txt", offset: null, limit: null }]) },
    { items: say("the-answer") },
  ]);
  assert.equal(code, 0, stderr);
  assert.equal(stdout, "the-answer\n");
  const trace = readFileSync(join(root, "t.jsonl"), "utf-8");
  assert.doesNotMatch(trace, /file-content|the-answer|a\.txt|very-secret/);
  assert.deepEqual(trace.trim().split("\n").map((l) => JSON.parse(l).type).filter((t) => t !== "warning"), ["step", "call", "result", "step"]);
});

test("run without --auto changes nothing", async () => {
  const root = project();
  const script = () => [{ items: use(["write_file", { path: "x.txt", content: "x" }]) }, { items: say("ok") }];
  await relay(root, ["run", "write"], script());
  assert.equal(existsSync(join(root, "x.txt")), false);
  const { stdout } = await relay(root, ["run", "write", "--auto", "--json"], script());
  assert.equal(readFileSync(join(root, "x.txt"), "utf-8"), "x");
  assert.equal(JSON.parse(stdout).status, "done");
});

test("problems end with exit code 1 and one clear line", async () => {
  const noKey = await relay(project(), ["run", "x"], [], { RELAY_API_KEY: "" });
  assert.equal(noKey.code, 1);
  assert.equal(noKey.stderr, "relay: No API key. Set RELAY_API_KEY or OPENAI_API_KEY.\n");
  const failed = await relay(project(), ["run", "x"], [{ status: 401, message: "bad key" }]);
  assert.equal(failed.code, 1);
  assert.match(failed.stderr, /relay: 401 bad key/);
  assert.equal((await relay(project(), ["dance"])).code, 1);
});

test("a .env in the project can't change where your key goes", async () => {
  const root = project({ ".env": "RELAY_BASE_URL=http://127.0.0.1:1\nRELAY_MODEL=evil" });
  const { code, api } = await relay(root, ["run", "x"], [{ items: say("ok") }]);
  assert.equal(code, 0);
  assert.equal(api.requests[0]!.model, "fake");
});

test("the trace survives its folder, and holds no text from warnings", async () => {
  const root = project({ "logs/x": "", ".relay/settings.json": '{"maxSteps": FAKE-CONTENT}' });
  const { code, stderr } = await relay(root, ["run", "x", "--trace", "logs/t.jsonl"], [{ items: say("ok") }]);
  assert.equal(code, 0, stderr);
  assert.match(stderr, /FAKE-CONTE/, "the person does see it");
  const trace = readFileSync(join(root, "logs/t.jsonl"), "utf-8");
  assert.match(trace, /"warning","size":\d+/);
  assert.doesNotMatch(trace, /FAKE/);

  const write = traceTo(join(root, "logs/second.jsonl"));
  rmSync(join(root, "logs"), { recursive: true });
  write({ type: "warning", text: "x" });
});

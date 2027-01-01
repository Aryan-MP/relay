import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { useTempProject } from "./helpers.js";
import { runShell } from "../src/tools/shell.js";

const root = useTempProject();

test("runs in the project root and returns stdout and stderr", async () => {
  assert.equal((await runShell("pwd")).trim(), root);
  const both = await runShell("echo out; echo warn >&2");
  assert.match(both, /out/);
  assert.match(both, /warn/);
  assert.equal(await runShell("true"), "(no output)");
});

test("reports a failing command with its exit code and output", async () => {
  const result = await runShell("echo partial; echo broken >&2; exit 3");
  assert.match(result, /^error: command exited with code 3/);
  assert.match(result, /partial/);
  assert.match(result, /broken/);
});

test("kills the whole process tree on timeout, not only the shell", async () => {
  const started = Date.now();
  const result = await runShell("sh -c 'sleep 1.5; touch survived' & wait", { timeoutMs: 300 });
  assert.match(result, /^error: command timed out after 300ms/);
  assert.ok(Date.now() - started < 1200, "should return at the timeout");
  await sleep(1800);
  assert.equal(existsSync("survived"), false, "the child outlived the timeout");
});

test("stops runaway output and says so, without calling it a timeout", async () => {
  const result = await runShell("yes", { timeoutMs: 5000, maxBytes: 10_000 });
  assert.match(result, /^error: output exceeded 10000 bytes/);
  assert.doesNotMatch(result, /timed out/);
  assert.ok(result.length < 11_000);
});

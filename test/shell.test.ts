import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { runShell } from "../src/tools/shell.js";
import { project } from "./helpers.js";

test("returns what was printed, or the exit code with what was printed", async () => {
  const cwd = project();
  assert.equal((await runShell("pwd", { cwd })).trim(), cwd);
  assert.equal(await runShell("true", { cwd }), "(no output)");
  await assert.rejects(runShell("echo partial; echo broken >&2; exit 3", { cwd }), (err: Error) => /^exit code 3\n/.test(err.message) && /partial/.test(err.message) && /broken/.test(err.message));
});

test("a command doesn't see the API key", async () => {
  process.env.RELAY_API_KEY = process.env.OPENAI_API_KEY = "sk-very-secret";
  process.env.MY_FLAG = "on";
  const cwd = project();
  assert.doesNotMatch(await runShell("env; echo $RELAY_API_KEY", { cwd }), /very-secret|MY_FLAG/);
  assert.match(await runShell("env", { cwd, passEnv: ["MY_FLAG"] }), /MY_FLAG=on/);
});

test("the time limit holds, also for programs that leave the process group", async () => {
  const cwd = project();
  const started = Date.now();
  // setsid, by way of Python, because macOS has no setsid command.
  const escape = `python3 -c "import os,time; os.setsid(); time.sleep(2); open('survived','w')"`;
  await assert.rejects(runShell(`(sleep 2; touch survived) & ${escape} & wait`, { cwd, timeoutMs: 700 }), /stopped after 0.7 seconds/);
  assert.ok(Date.now() - started < 2_000);
  await sleep(2_200);
  assert.equal(existsSync(join(cwd, "survived")), false);
});

test("a program left in the background doesn't hold up the answer, and ends with the command", async () => {
  const cwd = project();
  const started = Date.now();
  assert.match(await runShell("(sleep 1.5; touch survived) & echo started", { cwd }), /started/);
  assert.ok(Date.now() - started < 1_300);
  await sleep(1_700);
  assert.equal(existsSync(join(cwd, "survived")), false);
});

test("endless output is stopped and reported as that", async () => {
  await assert.rejects(runShell("yes", { cwd: project(), maxBytes: 10_000 }), /printed more than 10000 bytes/);
});

test("a command has no keyboard to wait for", async () => {
  assert.equal(await runShell("cat", { cwd: project() }), "(no output)");
});

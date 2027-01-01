import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Journal } from "../src/journal.js";
import { FakeApi, problemWith, say, use } from "./fake-api.js";
import { project, start } from "./helpers.js";

const fileOf = (root: string) => join(root, ".relay/sessions", readdirSync(join(root, ".relay/sessions"))[0]!);

test("comes back exactly as it was, and only you can read the file", () => {
  const root = project();
  const journal = Journal.create(root);
  journal.add({ role: "developer", content: "rules" }, { role: "user", content: "hé 👋" });
  journal.rewrite([{ role: "user", content: "short" }], "summarized");
  journal.add(...say("ok"));
  const again = Journal.latest(root)!;
  assert.deepEqual(again.history, journal.history);
  assert.equal(again.id, journal.id);
  assert.equal(statSync(fileOf(root)).mode & 0o777, 0o600);
  assert.match(readFileSync(join(root, ".relay/.gitignore"), "utf-8"), /sessions/);
});

test("cut at any byte, the file still opens and the history is one the API accepts", () => {
  const root = project();
  const journal = Journal.create(root);
  journal.add({ role: "user", content: "gö" });
  const step = use(["a", {}], ["b", {}]);
  journal.add(...step);
  for (const call of step.slice(1)) {
    journal.running(call.call_id);
    journal.add({ type: "function_call_output", call_id: call.call_id, output: "dönе" });
  }
  journal.add(...say("fertig"));
  const path = fileOf(root);
  const bytes = readFileSync(path);
  const firstLine = bytes.indexOf(10) + 1;
  for (let length = firstLine; length <= bytes.length; length++) {
    writeFileSync(path, bytes.subarray(0, length));
    const again = Journal.latest(root)!;
    assert.equal(problemWith(again.history), null, `cut at ${length}`);
    again.add({ role: "user", content: "go on" });
    assert.deepEqual(Journal.latest(root)!.history.at(-1), { role: "user", content: "go on" }, `cut at ${length}`);
  }
});

test("a file that isn't a session is skipped", () => {
  const root = project();
  const journal = Journal.create(root);
  journal.add({ role: "user", content: "real" });
  for (const junk of ["", "not json\n", "{}\n"]) {
    writeFileSync(join(root, ".relay/sessions/zz.jsonl"), junk);
    assert.equal(Journal.latest(root)!.id, journal.id);
  }
});

// The important one: a real process, killed without warning in the middle of a tool call.
test("after kill -9 during a command, the next run knows what is uncertain and repeats nothing", async () => {
  const root = project();
  const command = "echo charged >> payments.txt; sleep 30";
  const api = new FakeApi((_r, i) => ({ items: i === 0 ? use(["run_command", { command, timeout_seconds: null }], ["write_file", { path: "later.txt", content: "x" }]) : say("ok") }));
  const baseURL = await api.start();
  const child = spawn(process.execPath, ["--import", "tsx", new URL("./crash-run.ts", import.meta.url).pathname, root, baseURL], { stdio: "inherit" });
  for (let i = 0; i < 100 && !existsSync(join(root, "payments.txt")); i++) await sleep(50);
  child.kill("SIGKILL");
  await new Promise((resolve) => child.once("exit", resolve));
  appendFileSync(fileOf(root), '{"type":"items","items":[{"type":"function_c'); // and the last write was cut short

  const { engine, outputs, api: second } = await start(root, [{ items: say("I will check first") }], { resume: true });
  assert.equal(engine.session.resumed, true);
  assert.match(outputs()[0]!, /may or may not have taken effect/);
  assert.match(outputs()[1]!, /stopped before this ran. It had no effect/);
  await engine.send("go on");
  assert.match(JSON.stringify(second.requests[0]!.input), /may or may not/);
  assert.equal(readFileSync(join(root, "payments.txt"), "utf-8"), "charged\n", "the command ran once");
  api.stop();
});

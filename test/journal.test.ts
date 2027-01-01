import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { dataDir, Journal } from "../src/journal.js";
import { FakeApi, problemWith, say, use } from "./fake-api.js";
import { project, start } from "./helpers.js";

const fileOf = (dir: string) => join(dir, readdirSync(dir).find((f) => f.endsWith(".jsonl"))!);

test("comes back exactly as it was, and only you can read the file", () => {
  const dir = dataDir("/work/shop", "sessions", project());
  const journal = Journal.create(dir);
  journal.add({ role: "developer", content: "rules" }, { role: "user", content: "hé 👋" });
  journal.rewrite([{ role: "user", content: "short" }], "summarized");
  journal.add(...say("ok"));
  journal.close();
  const again = Journal.latest(dir)!;
  assert.deepEqual(again.history, journal.history);
  assert.equal(again.id, journal.id);
  assert.equal(statSync(fileOf(dir)).mode & 0o777, 0o600);
  assert.equal(statSync(dir).mode & 0o777, 0o700);
});

test("cut at any byte, the file still opens and the history is one the API accepts", () => {
  const dir = project();
  const journal = Journal.create(dir);
  journal.add({ role: "user", content: "gö" });
  const step = use(["a", {}], ["b", {}]);
  journal.add(...step);
  for (const call of step.slice(1)) {
    journal.running(call.call_id);
    journal.add({ type: "function_call_output", call_id: call.call_id, output: "dönе" });
  }
  journal.add(...say("fertig"));
  journal.close();
  const path = fileOf(dir);
  const bytes = readFileSync(path);
  const said = bytes.indexOf(10, bytes.indexOf(10) + 1); // from where there is a message to come back to
  for (let length = said; length <= bytes.length; length++) {
    writeFileSync(path, bytes.subarray(0, length));
    const again = Journal.latest(dir)!;
    assert.equal(problemWith(again.history), null, `cut at ${length}`);
    again.add({ role: "user", content: "go on" });
    again.close();
    const third = Journal.latest(dir)!;
    assert.deepEqual(third.history.at(-1), { role: "user", content: "go on" }, `cut at ${length}`);
    third.close();
  }
});

test("a file that isn't a session is skipped", () => {
  const dir = project();
  const journal = Journal.create(dir);
  journal.add({ role: "user", content: "real" });
  journal.close();
  for (const junk of ["", "not json\n", "{}\n"]) {
    writeFileSync(join(dir, "zz.jsonl"), junk);
    const found = Journal.latest(dir)!;
    assert.equal(found.id, journal.id);
    found.close();
  }
});

test("one session can't be open twice, also when several start at the same moment", async () => {
  const dir = project();
  const journal = Journal.create(dir);
  journal.add({ role: "user", content: "hi" });
  assert.throws(() => Journal.latest(dir), /still open in another Relay/);
  journal.close();
  const code = `import { Journal } from ${JSON.stringify(new URL("../src/journal.ts", import.meta.url).href)};
    await new Promise((r) => setTimeout(r, Number(process.argv[2]) - Date.now()));
    try { globalThis.held = Journal.latest(process.argv[1]); console.log("mine"); setTimeout(() => {}, 1500); } catch (err) { console.log(err.message); }`;
  const at = String(Date.now() + 1_500);
  const answers = await Promise.all(Array.from({ length: 6 }, async () => {
    const child = spawn(process.execPath, ["--import", import.meta.resolve("tsx"), "--input-type=module", "-e", code, dir, at], { stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    await new Promise((resolve) => child.once("close", resolve));
    return out.trim();
  }));
  assert.deepEqual(answers.sort(), ["This session is still open in another Relay.", "This session is still open in another Relay.", "This session is still open in another Relay.", "This session is still open in another Relay.", "This session is still open in another Relay.", "mine"]);
});

test("a session in which nobody said anything doesn't hide the one before it", () => {
  const dir = project();
  const work = Journal.create(dir);
  work.add({ role: "developer", content: "rules" }, { role: "user", content: "the work" });
  work.close();
  const path = fileOf(dir);
  writeFileSync(join(dir, "zz.jsonl"), '{"type":"start","id":"zz","at":"","version":1}\n{"type":"items","items":[{"role":"developer","content":"rules"}]}\n');
  const past = new Date(Date.now() - 60_000);
  utimesSync(path, past, past);
  assert.equal(Journal.latest(dir)!.id, work.id);
});

test("a write that fails halfway costs that entry and nothing after it", () => {
  const dir = project();
  const journal = Journal.create(dir);
  const [, call] = use(["a", {}]);
  journal.add(...use(["first", {}]).slice(0, 0), { role: "user", content: "before" }, call!);
  appendFileSync(fileOf(dir), '{"type":"items","items":[{"type":"function_call_out'); // the disk was full
  (journal as any).torn = true;
  journal.settle();
  for (let i = 0; i < 50; i++) journal.add({ role: "user", content: `after ${i}` });
  journal.close();
  assert.deepEqual(Journal.latest(dir)!.history, journal.history);
  assert.equal(problemWith(journal.history.map((i) => ({ ...i, needs: undefined }))), null);
});

// The important one: a real process, killed without warning in the middle of a tool call.
test("after kill -9 during a command, the next run says what is uncertain, and Relay itself repeats nothing", async () => {
  const root = project();
  const home = project();
  const sessions = dataDir(root, "sessions", home);
  const command = "echo charged >> payments.txt; sleep 30";
  const api = new FakeApi((_r, i) => ({ items: i === 0 ? use(["run_command", { command, timeout_seconds: null }], ["write_file", { path: "later.txt", content: "x" }]) : say("ok") }));
  const baseURL = await api.start();
  const child = spawn(process.execPath, ["--import", "tsx", new URL("./crash-run.ts", import.meta.url).pathname, root, home, baseURL], { stdio: "inherit" });
  for (let i = 0; i < 100 && !existsSync(join(root, "payments.txt")); i++) await sleep(50);
  child.kill("SIGKILL");
  await new Promise((resolve) => child.once("exit", resolve));
  appendFileSync(fileOf(sessions), '{"type":"items","items":[{"type":"function_c'); // and the last write was cut short

  const { engine, outputs, api: second } = await start(root, [{ items: say("I will check first") }], { resume: true, home });
  assert.equal(engine.session.resumed, true);
  assert.match(outputs()[0]!, /may or may not have taken effect/);
  assert.match(outputs()[1]!, /stopped before this ran. It had no effect/);
  await engine.send("go on");
  assert.match(JSON.stringify(second.requests[0]!.input), /may or may not/);
  assert.equal(readFileSync(join(root, "payments.txt"), "utf-8"), "charged\n", "the command ran once");
  api.stop();
});

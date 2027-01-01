import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dataDir } from "../src/journal.js";
import { problemWith, say, use } from "./fake-api.js";
import { project, start } from "./helpers.js";

const read = (path: string) => ["read_file", { path, offset: null, limit: null }] as [string, unknown];

test("runs tools and returns the answer", async () => {
  const root = project({ "a.txt": "hello" });
  const { engine, api, outputs } = await start(root, [{ items: use(read("a.txt")) }, { items: say("It says hello") }]);
  assert.deepEqual(await engine.send("what is in a.txt?"), { status: "done", text: "It says hello", steps: 2 });
  assert.deepEqual(outputs(), ["1\thello"]);
  assert.equal(api.requests[1]!.store, false);
  assert.deepEqual(api.requests[1]!.tools, api.requests[0]!.tools);
});

test("a wrong call goes back to the model as an error, and the session stays valid", async () => {
  const { engine, outputs } = await start(project(), [
    { items: use(["read_file", '{"path": '], ["no_such_tool", {}], ["read_file", { path: 7, offset: null, limit: null }], read("../../etc/passwd"), read("gone.txt")) },
    { items: say("sorry") },
  ]);
  assert.equal((await engine.send("go")).status, "done");
  const expected = [/not a JSON object/, /no tool called no_such_tool/, /path must be string/, /outside the project/, /ENOENT/];
  outputs().forEach((output, i) => assert.match(output, expected[i]!));
  assert.equal(outputs().length, 5);
});

test("a model that never finishes is stopped, and can go on", async () => {
  const root = project({ "a.txt": "x" });
  const { engine, api } = await start(root, () => ({ items: use(read("a.txt")) }), { settings: { maxSteps: 7 } });
  assert.deepEqual(await engine.send("loop"), { status: "step-limit", text: "", steps: 7 });
  assert.equal(api.requests.length, 7);
  api.reply = () => ({ items: say("finished") });
  assert.equal((await engine.send("go on")).text, "finished");
});

test("one huge output can't fill the context", async () => {
  const root = project({ "big.txt": "word ".repeat(4_000_000) });
  const { engine, outputs } = await start(root, [{ items: use(read("big.txt"), ["grep_files", { pattern: "word", glob: "*" }]) }, { items: say("ok") }]);
  await engine.send("read it");
  assert.match(outputs()[0]!, /line cut, 20000000 characters/);
  assert.match(outputs()[1]!, /^big\.txt:1: word/);
  for (const output of outputs()) assert.ok(output.length <= 31_000, `${output.length} characters`);
});

test("a broken connection is tried again, and the half answer is not kept", async () => {
  const { engine, api, events } = await start(project(), [{ breakAfter: "The answer is 4" }, { items: say("The answer is 42") }]);
  assert.equal((await engine.send("?")).text, "The answer is 42");
  assert.equal(events.filter((e) => e.type === "retry").length, 1);
  assert.doesNotMatch(JSON.stringify(engine.history), /is 4"/);
  assert.equal(api.requests.length, 2);
});

test("an answer that is cut off keeps its text and drops the half tool call", async () => {
  const { engine } = await start(project(), [
    { items: [...say("I will now"), ...use(["write_file", '{"path":"a'])], cutOff: "max_output_tokens" },
    { items: say("better") },
  ]);
  const first = await engine.send("go");
  assert.equal(first.status, "cut-off");
  assert.match(first.text, /I will now\n\[cut off: max_output_tokens\]/);
  assert.equal(problemWith([...engine.history]), null);
  assert.equal((await engine.send("again")).text, "better");
});

test("cancelling while the model thinks leaves a session that works", async () => {
  const { engine, api } = await start(project(), () => ({ hang: true }));
  assert.equal((await engine.send("go", AbortSignal.timeout(150))).status, "cancelled");
  api.reply = () => ({ items: say("hi") });
  assert.equal((await engine.send("still there?")).text, "hi");
});

test("cancelling during a command stops it, and the calls after it don't run", async () => {
  const root = project();
  const { engine, api, outputs } = await start(
    root,
    [{ items: use(["run_command", { command: "sleep 30", timeout_seconds: null }], ["write_file", { path: "after.txt", content: "x" }]) }],
    { settings: { allowTools: [] }, ask: async () => "yes" },
  );
  const started = Date.now();
  assert.equal((await engine.send("go", AbortSignal.timeout(300))).status, "cancelled");
  assert.ok(Date.now() - started < 3_000);
  assert.match(outputs()[0]!, /cancelled by the user; the command was stopped/);
  assert.match(outputs()[1]!, /cancelled by the user before it ran/);
  assert.equal(existsSync(join(root, "after.txt")), false);
  api.reply = () => ({ items: say("ok") });
  assert.equal((await engine.send("next")).status, "done");
});

test("old outputs are cleared in one go, and rarely", async () => {
  const root = project({ "a.txt": "yyyyyyy\n".repeat(1_000) });
  const { engine, api, events } = await start(root, (_r, i) => ({ items: i < 40 ? use(read("a.txt")) : say("done") }), {
    settings: { contextTokens: 40_000 },
  });
  assert.equal((await engine.send("read it 40 times")).status, "done");
  const cleared = events.filter((e) => e.type === "cleared");
  assert.ok(cleared.length >= 2 && cleared.length <= 10, `${cleared.length} times`);
  for (const e of cleared) assert.ok(e.before - e.after > 5_000, "each time frees a lot");
  assert.ok(Math.max(...api.usage.map((u) => u.input)) < 40_000, "the budget holds");
});

test("when clearing isn't enough, the conversation is summarized and goes on", async () => {
  const root = project();
  let n = 0;
  const { engine, api, events, home } = await start(
    root,
    (request) => {
      if (request.tool_choice === "none") return { items: say("SUMMARY: the code is 4711") };
      return { items: say("words ".repeat(700) + n++) };
    },
    { settings: { contextTokens: 8_000 } },
  );
  for (let i = 0; i < 12; i++) await engine.send(`question ${i}`);
  const summaries = events.filter((e) => e.type === "summarized");
  assert.ok(summaries.length >= 1 && summaries.length <= 4, `${summaries.length} summaries`);
  for (const s of summaries) assert.ok(s.usage.cached / s.usage.input > 0.5, "the summary request uses the cache");
  assert.match(JSON.stringify(api.requests.at(-1)!.input), /the code is 4711/);
  assert.match(JSON.stringify(api.requests.at(-1)!.input), /question 0/, "the user's words stay");
  const file = readFileSync(join(dataDir(root, "sessions", home), `${engine.session.id}.jsonl`), "utf-8");
  assert.ok(file.length > JSON.stringify(engine.history).length, "the original is still on disk");
});

test("when the model's real limit is lower than the budget, Relay makes room and goes on", async () => {
  const root = project({ "a.txt": "zzzzzzz\n".repeat(2_500) });
  const limit = 12_000;
  const { engine, events } = await start(root, (request, i) => {
    if (JSON.stringify(request.input).length / 4 > limit) return { status: 400, code: "context_length_exceeded", message: "too long" };
    return { items: request.tool_choice === "none" ? say("SUMMARY") : i < 6 ? use(read("a.txt")) : say("done") };
  });
  assert.equal((await engine.send("go")).status, "done");
  assert.match(events.find((e) => e.type === "warning" && /can't take/.test(e.text)).text, /lower contextTokens/);
});

test("project instructions come from AGENTS.md", async () => {
  const root = project();
  writeFileSync(join(root, "AGENTS.md"), "Use tabs.");
  const { engine } = await start(root, []);
  assert.match(engine.history[0]!.content, /Use tabs\./);
});

test("an empty answer is tried again, and a refusal is shown", async () => {
  const lonely = [{ type: "reasoning", id: "rs_x", summary: [] }];
  const { engine, api } = await start(project(), [{ items: lonely }, { items: say("here") }, { items: lonely }, { items: lonely }, { items: lonely }, { items: say("back") }]);
  assert.equal((await engine.send("a")).text, "here");
  await assert.rejects(engine.send("b"), /empty answer/);
  assert.equal((await engine.send("c")).text, "back", "the session still works");
  assert.equal(api.requests.length, 6);
});

test("a long chat with a model that takes less than the budget goes on", async () => {
  const limit = 9_000;
  const { engine } = await start(project(), (request) => {
    if (JSON.stringify(request.input).length / 4 > limit) return { status: 400, code: "context_length_exceeded", message: "too long" };
    return { items: say(request.tool_choice === "none" ? "SUMMARY" : "words ".repeat(900)) };
  });
  for (let i = 0; i < 20; i++) assert.equal((await engine.send(`question ${i}`)).status, "done");
});

test("many large results in one step share the room that is left", async () => {
  const root = project({ "a.txt": "zzzzzzz\n".repeat(5_000) });
  const { engine, api } = await start(root, [{ items: use(...Array.from({ length: 8 }, () => read("a.txt"))) }, { items: say("ok") }], { settings: { contextTokens: 16_000 } });
  assert.equal((await engine.send("go")).status, "done");
  assert.ok(api.usage.at(-1)!.input < 16_000, `${api.usage.at(-1)!.input}`);
});

test("the budget also holds when the provider doesn't count tokens", async () => {
  const root = project({ "a.txt": "yyyyyyy\n".repeat(1_000) });
  const { engine, api, events } = await start(root, (_r, i) => ({ items: i < 30 ? use(read("a.txt")) : say("done") }), { settings: { contextTokens: 20_000 } });
  api.countTokens = false;
  await engine.send("go");
  assert.ok(events.some((e) => e.type === "cleared"));
  assert.ok(Math.max(...api.usage.map((u) => u.input)) < 20_000);
});

test("doesn't start in the home folder", async () => {
  const home = project({ "work/a.txt": "" });
  await assert.rejects(start(home, [], { home }), /in a project folder/);
  await start(join(home, "work"), [], { home });
});

test("a session much larger than the model's window comes back", async () => {
  for (const limit of [30_000, 12_000]) {
    const root = project();
    const { engine, home } = await start(root, () => ({ items: say("words ".repeat(1_500)) }));
    for (let i = 0; i < 35; i++) await engine.send(`question ${i}`);
    await engine.close();
    const second = await start(root, (request) => {
      if (JSON.stringify(request).length / 4 > limit) return { status: 400, code: "context_length_exceeded", message: "too long" };
      return { items: say(request.tool_choice === "none" ? "SUMMARY" : "going on") };
    }, { resume: true, home });
    assert.equal(second.engine.session.resumed, true);
    assert.equal((await second.engine.send("go on")).text, "going on");
    assert.ok(second.events.some((e) => e.type === "warning" && /only saw the newest/.test(e.text)));
    const before = second.api.requests.length;
    await second.engine.send("and on");
    assert.equal(second.api.requests.length, before + 1, "it has learned the limit");
  }
});

test("a message that is too long for the model is refused, and a shorter one works", async () => {
  const { engine } = await start(project(), (request) =>
    JSON.stringify(request).length / 4 > 10_000
      ? { status: 400, code: "context_length_exceeded", message: "too long" }
      : { items: say(request.tool_choice === "none" ? "SUMMARY" : "ok") });
  await assert.rejects(engine.send("x".repeat(80_000)), /last message is too long for this model/);
  assert.equal((await engine.send("short")).text, "ok");
});

test("too long also counts when the model says it after the answer has started", async () => {
  const root = project({ "a.txt": "zzzzzzz\n".repeat(2_500) });
  const { engine } = await start(root, (_r, i) =>
    i === 2 ? { failed: "context_length_exceeded" } : { items: i < 2 ? use(read("a.txt")) : say("done") });
  assert.equal((await engine.send("go")).text, "done");
});

test("a listener that fails doesn't end the work or answer a call twice", async () => {
  const { engine, outputs } = await start(project({ "a.txt": "x" }), [{ items: use(read("a.txt")) }, { items: say("done") }], {
    on: () => {
      throw new Error("disk full");
    },
  });
  assert.equal((await engine.send("go")).text, "done");
  assert.equal(outputs().length, 1);
});

const tooLong = { status: 400, code: "context_length_exceeded", message: "too long" };

test("large results that don't fit together are shortened, not blamed on the user", async () => {
  const root = project({ "a.txt": "zzzzzzz\n".repeat(5_000) });
  for (const [files, limit] of [[5, 32_000], [10, 64_000], [5, 12_000]] as const) {
    const { engine } = await start(root, (request, i) => {
      if (JSON.stringify(request).length / 4 > limit) return tooLong;
      return { items: request.tool_choice === "none" ? say("SUMMARY") : i === 0 ? use(...Array.from({ length: files }, () => read("a.txt"))) : say("done") };
    });
    assert.equal((await engine.send("read all files")).text, "done", `${files} files, ${limit}`);
    assert.equal(problemWith([...engine.history]), null);
  }
});

test("long instructions and a small window leave a session that works", async () => {
  const root = project();
  const settings = { instructions: "rule ".repeat(12_000) };
  const { engine, home } = await start(root, () => ({ items: say("words ".repeat(1_500)) }), { settings });
  for (let i = 0; i < 35; i++) await engine.send(`question ${i}`);
  await engine.close();
  const second = await start(root, (request) =>
    JSON.stringify(request).length / 4 > 32_000 ? tooLong : { items: say(request.tool_choice === "none" ? "SUMMARY" : "words ".repeat(700)) },
    { resume: true, home, settings });
  for (let i = 0; i < 25; i++) assert.equal((await second.engine.send(`more ${i}`)).status, "done");
});

test("a long output can be read back when ~/.relay is a link, and a made-up tool name stays out of the events", async () => {
  const root = project({ "a.txt": "line\n".repeat(20) });
  const home = project();
  symlinkSync(project(), join(home, ".relay"));
  const command = "node -e \"console.log('word '.repeat(20000))\"";
  const { engine, outputs, events } = await start(
    root,
    (request, i) => {
      if (i === 0) return { items: use(["run_command", { command, timeout_seconds: null }], ["SECRET TEXT", {}]) };
      if (i > 1) return { items: say("ok") };
      const path = /\S+_0\.txt/.exec(request.input.find((item: any) => item.type === "function_call_output").output)![0];
      return { items: use(read(path)) };
    },
    { home, ask: async () => "yes" },
  );
  await engine.send("go");
  assert.match(outputs()[2]!, /^1\tword word/);
  assert.ok(!events.some((e) => e.name === "SECRET TEXT"));
});

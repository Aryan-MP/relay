import { test } from "node:test";
import assert from "node:assert/strict";
import { Budget, clearOldOutputs, estimateTokens, isSafeCut, withSummary } from "../src/context.js";
import { problemWith, say, use } from "./fake-api.js";

const system = { role: "developer", content: "rules" };
const user = (content: string) => ({ role: "user", content });
const result = (call: any, output: string) => ({ type: "function_call_output", call_id: call.call_id, output });
const calls = (items: any[]) => items.filter((i) => i.type === "function_call");

/** Steps with two calls each, like a real session. */
function session(steps: number, size = 4_000): any[] {
  const history: any[] = [system, user("please fix the login page")];
  for (let i = 0; i < steps; i++) {
    const step = use(["read_file", { path: `a${i}` }], ["read_file", { path: `b${i}` }]);
    history.push(...step, ...calls(step).map((c) => result(c, "x".repeat(size))));
  }
  return history;
}

test("whatever the length and the budget, a summary leaves a history that the API accepts", () => {
  const full = [...session(4), ...say("done"), user("next"), ...session(3).slice(2), ...say("done again")];
  for (let length = 2; length <= full.length; length++) {
    const history = full.slice(0, length);
    if (problemWith(history)) continue; // not a state the engine can be in
    for (const budget of [100, 5_000, 20_000, 60_000, 200_000]) {
      const shorter = withSummary(history, "SUMMARY", budget).history;
      assert.equal(problemWith(shorter), null, `length ${length}, budget ${budget}`);
      assert.deepEqual(shorter[0], system);
    }
  }
});

test("a cut is only safe between steps", () => {
  const step = use(["a", {}], ["b", {}]);
  const history = [system, user("go"), ...step, ...calls(step).map((c) => result(c, "x")), ...say("ok"), user("next")];
  assert.deepEqual(history.map((_, i) => i).filter((i) => i > 0 && isSafeCut(history, i)), [1, 2, 7, 9]);
});

test("a summary keeps the user's own words", () => {
  const { history } = withSummary(session(6), "SUMMARY", 20_000);
  assert.equal(history[1]!.content, "please fix the login page");
  assert.match(history[2]!.content, /SUMMARY/);
});

test("a long message keeps its start and end, and what is left out is marked", () => {
  const long = `START ${"x".repeat(28_000)} END`;
  const chat = [system, user("never touch the database"), ...say("ok"), user(long), ...say("ok")];
  const { history } = withSummary(chat, "SUMMARY", 128_000 / 4);
  const text = history.map((i) => i.content);
  assert.equal(text[1], "never touch the database");
  assert.match(text[2], /^START x+\n\[\.\.\. \d+ characters left out \.\.\.\]\nx+ END$/);

  const many = [system, user("the task"), ...Array.from({ length: 60 }, (_, i) => [user(`${i} ${"y".repeat(500)}`), ...say("ok")]).flat()];
  const short = withSummary(many, "SUMMARY", 20_000).history.filter((i) => i.role === "user").map((i) => i.content);
  assert.equal(short[0], "the task");
  const shown = short.filter((t) => /^\d/.test(t)).length;
  const inTail = 60 - shown - Number(/\[(\d+) earlier messages from the user/.exec(short.join())![1]);
  assert.equal(inTail, 0, "every message is shown or counted");
  assert.ok(short.slice(0, -1).join("").length < 20_000 * 0.05 * 4 + 20_000 * 0.1 * 4);
});

test("clearing keeps the calls, the newest outputs and the small ones", () => {
  const history = session(5);
  history[5]!.output = "small";
  const cleared = clearOldOutputs(history, 3_000);
  assert.equal(problemWith(cleared.history), null);
  assert.equal(cleared.history.length, history.length);
  assert.equal(cleared.history[5]!.output, "small");
  assert.match(cleared.history[6]!.output, /^\[cleared to save space: 4000 characters from read_file/);
  assert.deepEqual(cleared.history.slice(-2), history.slice(-2));
  assert.equal(clearOldOutputs(cleared.history, 3_000).outputs, 0, "nothing is cleared twice");
});

test("an output that the model hasn't read yet is never cleared", () => {
  const history = session(1, 400_000);
  assert.equal(clearOldOutputs(history, 0).outputs, 0);
});

test("the size follows the API's count, also after clearing", () => {
  const budget = new Budget(10_000);
  const history = session(3);
  budget.record(history, 9_000);
  assert.equal(budget.used(history), 9_000 + estimateTokens([]));
  const { history: after } = clearOldOutputs(history, 0);
  const saved = estimateTokens(history) - estimateTokens(after);
  budget.shrunk(history, after);
  assert.ok(Math.abs(budget.used(after) - (9_000 - saved)) < 5);
});

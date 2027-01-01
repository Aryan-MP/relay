import { test } from "node:test";
import assert from "node:assert/strict";
import { compactHistory } from "../src/compaction.js";

let sent = "";
const client = {
  responses: {
    create: async (request: any) => {
      sent = request.input[0].content;
      return { output_text: "SUMMARY" };
    },
  },
} as any;
const system = { role: "developer", content: "rules" };
const user = (content: string) => ({ role: "user", content });
const reasoning = (id: string) => ({ type: "reasoning", id });
const fc = (id: string) => ({ type: "function_call", call_id: id, name: "read_file", arguments: "{}" });
const out = (id: string) => ({ type: "function_call_output", call_id: id, output: "x" });

test("summarizes old items, keeps recent ones and hands back what it removed", async () => {
  const history = [system, user("one"), user("two"), user("3"), user("4"), user("5"), user("6")];
  const result = await compactHistory(client, "m", history);
  assert.deepEqual(result.history.slice(-4), history.slice(-4));
  assert.match(result.history[1].content, /SUMMARY/);
  assert.deepEqual(result.removed, [history[1], history[2]]);
  assert.match(sent, /one/);
});

test("keeps the system instructions word for word", async () => {
  const { history } = await compactHistory(client, "m", [system, ...["1", "2", "3", "4", "5", "6"].map(user)]);
  assert.deepEqual(history[0], system);
});

// The API answers 400 to a tool result whose call is missing, or to a call
// separated from its reasoning item. Every cut position must avoid that.
test("never separates a tool call from its result or its reasoning", async () => {
  const full = [
    system, user("go"),
    reasoning("r1"), fc("a"), fc("b"), out("a"), out("b"),
    reasoning("r2"), fc("c"), out("c"),
    reasoning("r3"), { type: "message", role: "assistant", content: "done" }, user("next"),
  ];
  for (let length = 2; length <= full.length; length++) {
    const { history } = await compactHistory(client, "m", full.slice(0, length));
    history.forEach((item: any, i: number) => {
      if (item.type === "function_call_output") {
        assert.ok(history.slice(0, i).some((x: any) => x.type === "function_call" && x.call_id === item.call_id), `length ${length}`);
      }
      const at = full.indexOf(item);
      if (at > 0 && full[at - 1]!.hasOwnProperty("id")) assert.equal(history[i - 1], full[at - 1], `length ${length}`);
    });
  }
});

test("does nothing when there is nothing old to summarize", async () => {
  const short = [system, user("1"), user("2")];
  assert.deepEqual(await compactHistory(client, "m", short), { history: short, removed: [] });
  const once = (await compactHistory(client, "m", [system, ...["1", "2", "3", "4", "5", "6"].map(user)])).history;
  assert.deepEqual((await compactHistory(client, "m", once)).history, once, "a summary is not summarized again");
});

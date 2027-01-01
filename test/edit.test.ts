import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { useTempProject } from "./helpers.js";
import { executeTool } from "../src/tools/registry.js";

useTempProject();
const edit = (before: string, old_string: string, new_string: string) => {
  writeFileSync("f.txt", before);
  return executeTool("edit_file", { path: "f.txt", old_string, new_string });
};
const content = () => readFileSync("f.txt", "utf-8");

test("replaces one exact match", async () => {
  assert.equal(await edit("a b c", "b", "B"), "edited f.txt");
  assert.equal(content(), "a B c");
});

test("writes $ sequences literally", async () => {
  await edit("price X", "X", "$& $$5 $1 $`");
  assert.equal(content(), "price $& $$5 $1 $`");
});

test("leaves the file alone when the match is missing, repeated or empty", async () => {
  for (const [before, old] of [["abc", "z"], ["a a", "a"], ["x", ""]] as const) {
    assert.match(await edit(before, old, "NEW"), /^error: old_string/);
    assert.equal(content(), before);
  }
});

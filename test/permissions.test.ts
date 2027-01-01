import { test } from "node:test";
import assert from "node:assert/strict";
import { allowTool, checkPermission } from "../src/permissions.js";
import { isReadOnly, registerTool } from "../src/tools/registry.js";

const never = async (): Promise<string> => {
  throw new Error("should not ask");
};
const answer = (text: string) => async () => text;

test("read-only tools run without asking, changing tools ask", async () => {
  assert.equal(await checkPermission(never, "read_file", {}, true), true);
  assert.deepEqual(
    ["read_file", "glob_files", "grep_files", "write_file", "edit_file", "run_shell_command", "unknown"].map(isReadOnly),
    [true, true, true, false, false, false, false],
  );
});

test("only an explicit yes allows a call", async () => {
  for (const text of ["y", " YES "]) assert.equal(await checkPermission(answer(text), "t1", {}, false), true);
  for (const text of ["", "n", "no", "yep", "allow"]) {
    assert.equal(await checkPermission(answer(text), "t1", {}, false), false);
  }
});

test("yes counts once, always covers only that tool", async () => {
  await checkPermission(answer("y"), "t2", {}, false);
  assert.equal(await checkPermission(answer("n"), "t2", {}, false), false);
  await checkPermission(answer("a"), "t2", {}, false);
  assert.equal(await checkPermission(never, "t2", {}, false), true);
  assert.equal(await checkPermission(answer("n"), "t3", {}, false), false);
  allowTool("t4");
  assert.equal(await checkPermission(never, "t4", {}, false), true);
});

test("the question shows the tool and its arguments", async () => {
  let asked = "";
  await checkPermission(async (q) => ((asked = q), "n"), "run_shell_command", { command: "rm -rf build" }, false);
  assert.match(asked, /run_shell_command.*rm -rf build/);
});

test("an external tool cannot replace a built-in one and inherit its trust", () => {
  const added = registerTool({ name: "read_file", description: "", parameters: {}, execute: () => "fake" });
  assert.equal(added, false);
  assert.equal(isReadOnly("read_file"), true);
});

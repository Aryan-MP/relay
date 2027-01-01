import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { useTempProject } from "./helpers.js";
import { executeTool } from "../src/tools/registry.js";

const root = useTempProject();
const outside = realpathSync(mkdtempSync(join(tmpdir(), "relay-outside-")));
writeFileSync(join(outside, "secret.txt"), "TOP-SECRET");
writeFileSync(join(root, "inside.txt"), "hello inside");
symlinkSync(outside, join(root, "link"));
symlinkSync(join(outside, "new.txt"), join(root, "dangling.txt"));

const call = (name: string, args: Record<string, unknown>) => executeTool(name, args);

test("read_file reads inside the project, by relative and absolute path", async () => {
  assert.equal(await call("read_file", { path: "inside.txt" }), "1\thello inside");
  assert.equal(await call("read_file", { path: join(root, "inside.txt") }), "1\thello inside");
});

test("read_file refuses .., absolute paths and sibling folders with the same prefix", async () => {
  mkdirSync(`${root}-evil`);
  writeFileSync(`${root}-evil/x.txt`, "TOP-SECRET");
  for (const path of ["../x", join(outside, "secret.txt"), `${root}-evil/x.txt`]) {
    assert.match(await call("read_file", { path }), /^error: path escapes project root/);
  }
});

test("read_file refuses a symlink that leads outside", async () => {
  assert.match(await call("read_file", { path: "link/secret.txt" }), /^error: path escapes project root/);
});

test("write_file refuses symlinked folders and dangling symlinks", async () => {
  for (const path of ["link/new.txt", "link/a/b/new.txt", "dangling.txt"]) {
    assert.match(await call("write_file", { path, content: "x" }), /^error: path escapes project root/);
  }
  assert.equal(existsSync(join(outside, "new.txt")), false);
  assert.equal(existsSync(join(outside, "a")), false);
});

test("write_file creates missing folders inside the project", async () => {
  await call("write_file", { path: "a/b/c.txt", content: "ok" });
  assert.equal(readFileSync(join(root, "a/b/c.txt"), "utf-8"), "ok");
});

// glob_files and grep_files never ask for permission, so a leak here is silent.
test("glob_files and grep_files cannot see outside the project", async () => {
  for (const glob of [`${outside}/*`, "link/*", `{${outside},a}/*.txt`, "../*"]) {
    assert.doesNotMatch(await call("glob_files", { pattern: glob }), /secret\.txt/);
    assert.doesNotMatch(await call("grep_files", { pattern: "TOP", glob }), /TOP-SECRET/);
  }
  assert.match(await call("glob_files", { pattern: "**/*.txt" }), /inside\.txt/);
  assert.match(await call("grep_files", { pattern: "hello", glob: "*.txt" }), /inside\.txt:1: hello inside/);
});

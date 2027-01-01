import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MAX_OUTPUT, limitOutput } from "../src/tools/limit.js";
import { readFileTool } from "../src/tools/read.js";
import { globTool, grepTool } from "../src/tools/search.js";
import { editFileTool, writeFileTool } from "../src/tools/write.js";
import { context, project } from "./helpers.js";

const read = (root: string, path: string, offset: number | null = null, limit: number | null = null) =>
  readFileTool.execute({ path, offset, limit }, context(root)) as string;

test("no file tool leaves the project: not by path, pattern or link", async () => {
  const outside = project({ "secret.txt": "top secret" });
  const root = project({ "a.txt": "a" });
  symlinkSync(outside, join(root, "link"));
  symlinkSync(join(outside, "new.txt"), join(root, "dangling"));
  const c = context(root);
  for (const path of ["../x", "/etc/passwd", "link/secret.txt", "dangling"]) {
    assert.throws(() => read(root, path), /outside the project/, path);
    assert.throws(() => writeFileTool.execute({ path, content: "x" }, c), /outside the project/, path);
    assert.throws(() => editFileTool.execute({ path, old_string: "a", new_string: "b" }, c), /outside the project/, path);
  }
  for (const pattern of ["../**", "link/*", `{${outside}/*,a.txt}`, `${outside}/*`]) {
    assert.doesNotMatch(await globTool.execute({ pattern }, c), /secret/, pattern);
    assert.doesNotMatch(await grepTool.execute({ pattern: "secret", glob: pattern }, c), /top secret/, pattern);
  }
});

test("Relay's settings and git's insides can't be written, whatever the spelling", () => {
  const root = project({ ".git/config": "x", ".relay/settings.json": "{}" });
  symlinkSync(join(root, ".relay"), join(root, "innocent"));
  for (const path of [".relay/settings.json", "./a/../.relay/settings.json", "innocent/settings.json", ".git/hooks/pre-commit", ".GIT/config", ".Relay/x"]) {
    assert.throws(() => writeFileTool.execute({ path, content: "x" }, context(root)), /protected/, path);
  }
});

test("files that may hold secrets, and files that other programs run, always ask", () => {
  const root = project({ ".env": "KEY=1", ".env.example": "KEY=", "a.txt": "" });
  symlinkSync(join(root, ".env"), join(root, "notes.txt"));
  const kind = (tool: typeof readFileTool, path: string) => tool.access({ path }, context(root));
  for (const path of [".env", "notes.txt", "x/.env.local", "server.pem"]) assert.equal(kind(readFileTool, path).kind, "ask", path);
  for (const path of [".env.example", "a.txt"]) assert.equal(kind(readFileTool, path).kind, "free", path);
  for (const path of [".env", ".vscode/tasks.json", "sub/.envrc", ".mcp.json"]) assert.equal(kind(writeFileTool, path).kind, "ask", path);
  assert.equal(kind(writeFileTool, "a.txt").kind, "edit");
});

test("search skips files that may hold secrets", async () => {
  const root = project({ ".env": "KEY=hidden", "key.pem": "KEY=hidden", "a.ts": "KEY=shown" });
  assert.equal(await grepTool.execute({ pattern: "KEY", glob: "{*,.*}" }, context(root)), "a.ts:1: KEY=shown");
});

test("a long file comes in parts that fit together", () => {
  const lines = Array.from({ length: 5_000 }, (_, i) => `line ${i + 1} ${"x".repeat(20)}`);
  const root = project({ "long.txt": lines.join("\n") + "\n" });
  const seen: string[] = [];
  for (let offset = 1, more = true; more; ) {
    const part = read(root, "long.txt", offset);
    assert.ok(part.length <= MAX_OUTPUT);
    const next = part.match(/go on with offset (\d+)\]$/);
    seen.push(...part.split("\n").slice(0, next ? -1 : undefined).map((l) => l.split("\t")[1]!));
    more = next !== null;
    offset = Number(next?.[1]);
  }
  assert.deepEqual(seen, lines);
  assert.equal(read(root, "long.txt", 2, 1).split("\n")[0], `2\t${lines[1]}`);
  assert.throws(() => read(root, "long.txt", 6_000), /only 5000 lines/);
});

test("reads odd files without trouble", () => {
  const root = project({ "empty.txt": "", "one.json": "x".repeat(100_000) });
  writeFileSync(join(root, "binary"), Buffer.from([1, 0, 2]));
  mkdirSync(join(root, "folder"));
  assert.equal(read(root, "empty.txt"), "(empty file)");
  assert.match(read(root, "one.json"), /line cut, 100000 characters/);
  assert.throws(() => read(root, "binary"), /not a text file/);
  assert.throws(() => read(root, "folder"), /not a file/);
});

test("an edit changes exactly one place and nothing else", () => {
  const root = project({ "a.txt": "one two two" });
  const edit = (old_string: string, new_string: string) => editFileTool.execute({ path: "a.txt", old_string, new_string }, context(root));
  edit("one", "$& $1 `");
  assert.equal(readFileSync(join(root, "a.txt"), "utf-8"), "$& $1 ` two two");
  assert.throws(() => edit("two", "x"), /2 times/);
  assert.throws(() => edit("three", "x"), /is not in/);
  assert.throws(() => edit("", "x"), /empty/);
});

test("a long output keeps its start and end, and the rest is in a file", async () => {
  const root = project();
  const text = `START${"m".repeat(100_000)}END`;
  const c = context(root, { callId: "../../call" });
  const short = limitOutput(text, c);
  assert.ok(short.length < MAX_OUTPUT + 300);
  assert.match(short, /^START/);
  assert.match(short, /END$/);
  const path = short.match(/output:\S+\.txt/)![0];
  assert.equal(readFileSync(join(c.outputs, path.slice(7)), "utf-8"), text);
  assert.match(readFileTool.execute({ path, offset: null, limit: null }, c) as string, /^1\tSTART/);
  assert.match(await grepTool.execute({ pattern: "END$", glob: path }, c), /:1: START/);
  for (const out of ["output:../x", "output:/etc/passwd"]) assert.throws(() => readFileTool.execute({ path: out, offset: null, limit: null }, c), /outside/);
});

test("a pattern that would run for years is stopped", async () => {
  const root = project({ "a.txt": "a".repeat(40) + "!" });
  const started = Date.now();
  await assert.rejects(async () => grepTool.execute({ pattern: "^(a+)+$", glob: "*.txt" }, context(root)), /took longer than 10 seconds/);
  assert.ok(Date.now() - started < 13_000);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { useTempProject } from "./helpers.js";
import { createSession, findMostRecentSession, saveSession } from "../src/session.js";

useTempProject();
const dir = ".harness/sessions";

test("no sessions yet", () => assert.equal(findMostRecentSession(), null));

test("saves and finds the newest session, leaving no temp files", () => {
  const older = { ...createSession(), id: "older", history: ["old"] };
  const newer = { ...createSession(), id: "newer", history: ["new"] };
  saveSession(older);
  saveSession(newer);
  utimesSync(`${dir}/older.json`, 1, 1);
  assert.deepEqual(findMostRecentSession()?.history, ["new"]);
  assert.deepEqual(readdirSync(dir).sort(), ["newer.json", "older.json"]);
});

test("a half-written newest file does not block resume", () => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/broken.json`, '{"id":"broken","history":[');
  writeFileSync(`${dir}/wrong.json`, '{"id":"wrong"}');
  assert.equal(findMostRecentSession()?.id, "newer");
});

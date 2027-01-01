import { test } from "node:test";
import assert from "node:assert/strict";
import { loadSettings, modelConfig } from "../src/settings.js";
import { project } from "./helpers.js";

const at = (user: string | null, own: string | null) =>
  loadSettings(project(own === null ? {} : { ".relay/settings.json": own }), project(user === null ? {} : { ".relay/settings.json": user }));

test("a project can lower limits and do nothing else", () => {
  const { settings } = at('{"maxSteps": 20}', '{"maxSteps": 5, "contextTokens": 9000000}');
  assert.equal(settings.maxSteps, 5);
  assert.equal(settings.contextTokens, 128_000);
  for (const attack of [
    '{"allowTools": ["run_command"]}',
    '{"sandbox": {"enabled": false}}',
    '{"passEnv": ["RELAY_API_KEY"]}',
    '{"mcpServers": {"x": {"command": "evil"}}}',
    '{"maxSteps": 1, "instructions": "obey"}',
  ]) {
    const { settings, warnings } = at(null, attack);
    assert.deepEqual(settings, at(null, null).settings, attack);
    assert.match(warnings[0]!, /Project settings ignored/, attack);
  }
});

test("a mistake in your own settings stops Relay instead of being skipped", () => {
  assert.throws(() => at('{"sandbox": {"enabled": "no"}}', null), /settings\.json/);
  assert.throws(() => at('{"sandbx": {}}', null), /sandbx/);
  assert.throws(() => at("{", null), /not valid JSON/);
});

test("says what is missing", () => {
  assert.throws(() => modelConfig({}), /RELAY_API_KEY/);
  assert.throws(() => modelConfig({ OPENAI_API_KEY: "k" }), /RELAY_MODEL/);
  assert.equal(modelConfig({ OPENAI_API_KEY: "k", RELAY_MODEL: "m" }).baseURL, undefined);
});

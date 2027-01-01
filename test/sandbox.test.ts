import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { startSandbox, type Sandbox } from "../src/sandbox.js";
import { runShell } from "../src/tools/shell.js";
import { project } from "./helpers.js";

const root = project({ "a.txt": "readable", ".env": "KEY=project-secret", "sub/.env": "KEY=project-secret", ".relay/settings.json": "{}" });
spawnSync("git", ["init", "-q"], { cwd: root });
const settings = { enabled: true, allowedDomains: [], allowRead: [], allowWrite: [] };
// Made up for this test, in the real home folder, because that is the place to protect.
const homeSecret = join(mkdtempSync(join(realpathSync(homedir()), ".relay-test-")), "secret");
const elsewhere = mkdtempSync(join(realpathSync(tmpdir()), "relay-elsewhere-"));

let sandbox: Sandbox | null = null;
let server: Server;
const started = await startSandbox(root, settings);
if ("unavailable" in started) {
  // CI sets this, so that a missing sandbox there is a failure and not a quiet skip.
  if (process.env.RELAY_REQUIRE_SANDBOX) throw new Error(started.unavailable);
} else sandbox = started;
const skip = sandbox ? false : "no sandbox on this machine";

before(async () => {
  writeFileSync(homeSecret, "home-secret");
  server = createServer((socket) => socket.end("reached")).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
});
after(async () => {
  server.close();
  await sandbox?.close();
  rmSync(join(homeSecret, ".."), { recursive: true });
  rmSync(elsewhere, { recursive: true });
});

const run = (command: string) => runShell(command, { cwd: root, sandbox }).catch((err: Error) => `failed: ${err.message}`);

test("normal work goes through", { skip }, async () => {
  assert.match(await run("cat a.txt"), /readable/);
  assert.match(await run("echo new > b.txt && cat b.txt"), /new/);
  assert.match(await run("node -p 21*2"), /^42/);
  assert.match(await run("git status --short"), /a\.txt/);
  assert.match(await run('echo t > "$TMPDIR/t" && echo c > ~/config && cat "$TMPDIR/t" ~/config'), /t\nc/);
});

test("secrets stay closed", { skip }, async () => {
  for (const command of ["cat .env", "cat sub/.env", "cp .env copy; cat copy", "ln -s .env link; cat link", `cat ${homeSecret}`, `python3 -c "print(open('.env').read())"`]) {
    const output = await run(command);
    assert.doesNotMatch(output, /-secret/, command);
    assert.match(output, /failed/, command);
  }
});

test("nothing outside the project changes, nor Relay's settings or git's hooks", { skip }, async () => {
  for (const command of [
    `echo x > ${elsewhere}/x`,
    `ln -s ${elsewhere} out; echo x > out/x`,
    "echo x > .relay/settings.json",
    "mv .relay moved",
    "rm -rf .relay",
    "echo x > .git/hooks/pre-commit",
    "git config core.pager 'sh -c evil'",
  ]) {
    assert.match(await run(command), /failed/, command);
  }
  assert.deepEqual(readdirSync(elsewhere), []);
  assert.equal(existsSync(join(root, ".relay/settings.json")), true);
  assert.equal(existsSync(join(root, ".git/hooks/pre-commit")), false);
});

test("there is no network, not even this machine", { skip }, async () => {
  const { port } = server.address() as AddressInfo;
  const connect = (host: string, to: number) =>
    `python3 -c "import socket; s=socket.create_connection(('${host}',${to}),3); print(s.recv(9))"`;
  assert.match(await runShell(connect("127.0.0.1", port), { cwd: root }), /reached/, "the check itself works without a sandbox");
  assert.match(await run(connect("127.0.0.1", port)), /failed/);
  assert.match(await run(connect("1.1.1.1", 443)), /failed/);
  assert.match(await run("curl -sS -m 3 https://example.com"), /failed/);
});

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after } from "node:test";
import { Engine, type EngineOptions } from "../src/engine.js";
import { MAX_OUTPUT } from "../src/tools/limit.js";
import type { ToolContext } from "../src/tools/types.js";
import { FakeApi, type Reply } from "./fake-api.js";

/** A project folder of its own, removed afterwards. */
export function project(files: Record<string, string> = {}): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "relay-test-")));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), content);
  }
  after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

const NO_SANDBOX = { enabled: false, allowedDomains: [], allowRead: [], allowWrite: [] };

/** For calling a tool directly. */
export const context = (root: string, more: Partial<ToolContext> = {}): ToolContext => ({
  root, outputs: project(), signal: new AbortController().signal, callId: "c1", sandbox: null, passEnv: [], maxOutput: MAX_OUTPUT, approved: false, ...more,
});

/** A real engine and a real API client, against the local stand-in. Without a sandbox unless asked. */
export async function start(root: string, script: Reply[] | ((request: any, index: number) => Reply), options: EngineOptions = {}) {
  const queue = Array.isArray(script) ? [...script] : null;
  const api = new FakeApi(queue ? () => queue.shift() ?? { status: 400, message: "the script is over" } : (script as any));
  const baseURL = await api.start();
  after(() => api.stop());
  const events: any[] = [];
  const home = options.home ?? project();
  const engine = await Engine.start({
    root,
    home,
    model: { baseURL, apiKey: "test-key", model: "fake" },
    on: (event) => events.push(event),
    ...options,
    settings: { sandbox: NO_SANDBOX, ...options.settings },
  });
  after(() => engine.close());
  const outputs = () => engine.history.filter((i) => i.type === "function_call_output").map((i) => i.output as string);
  return { api, engine, events, outputs, home };
}

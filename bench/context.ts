// What does it cost to keep a long session inside its budget?
//
// Ten scripted sessions run through the real engine, the real tools and the
// real API client. Only the model is replaced: it always asks for the same
// tool calls. So every difference comes from Relay. The prompt cache is
// simulated (test/fake-api.ts) and a token is four characters.
//
//   npm run bench                        this version
//   npm run bench -- --v0 <folder>       a checkout of v0.1.0, next to it
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { FakeApi, say, use } from "../test/fake-api.js";

const { values } = parseArgs({ options: { v0: { type: "string" }, one: { type: "string" } } });
const BUDGET = 32_000;

type Call = ["read" | "grep" | "edit" | "shell", string, number?];
interface Scenario {
  name: string;
  /** One list of steps per message of the user. */
  turns: Call[][];
}

const times = (n: number, call: (i: number) => Call): Call[] => Array.from({ length: n }, (_, i) => call(i));
const SCENARIOS: Scenario[] = [
  { name: "one small fix", turns: [[["grep", "needle"], ["read", "small0.ts"], ["edit", "small0.ts", 0], ["shell", "echo tests pass"]]] },
  { name: "a question", turns: [[["grep", "needle"], ["read", "medium0.ts"]]] },
  { name: "read 30 files", turns: [times(30, (i) => ["read", `medium${i % 10}.ts`])] },
  { name: "fix and test, 20 rounds", turns: [times(40, (i) => (i % 2 ? ["shell", "seq 1 400"] : ["edit", "small1.ts", i]))] },
  { name: "a long chat", turns: Array.from({ length: 25 }, (_, i): Call[] => [["read", `small${i % 10}.ts`]]) },
  { name: "noisy tests", turns: [times(15, () => ["shell", "seq 1 6000"])] },
  { name: "one huge log", turns: [[["read", "huge.log"], ["grep", "ERROR"], ["read", "small2.ts"], ["edit", "small2.ts", 0]]] },
  { name: "many searches", turns: [times(40, (i) => ["grep", `value${i}`])] },
  { name: "a day of work", turns: Array.from({ length: 12 }, (_, i): Call[] => [["grep", `value${i}`], ["read", `medium${i % 10}.ts`], ["edit", `small${i % 10}.ts`, i], ["shell", "seq 1 300"]]) },
  { name: "120 steps in one go", turns: [times(120, (i) => (i % 3 ? ["read", `small${i % 10}.ts`] : ["shell", "seq 1 200"]))] },
];

function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), "relay-bench-"));
  const code = (lines: number, seed: number) =>
    Array.from({ length: lines }, (_, i) => `export const value${i + seed} = compute(${i}, "needle ${seed}");`).join("\n") + "\n// slot\n";
  for (let i = 0; i < 10; i++) {
    writeFileSync(join(root, `small${i}.ts`), code(40, i));
    writeFileSync(join(root, `medium${i}.ts`), code(250, i));
  }
  writeFileSync(join(root, "huge.log"), Array.from({ length: 60_000 }, (_, i) => `2027-01-01 ${i % 997 ? "INFO" : "ERROR"} request ${i} took ${i % 90} ms`).join("\n"));
  return root;
}

export interface Row {
  tokens: number;
  cached: number;
  requests: number;
  summaries: number;
  largest: number;
  failed: string;
}

async function play(scenario: Scenario, version: "v1" | "v0", threshold: number): Promise<Row> {
  const root = makeProject();
  process.chdir(root);
  const v0 = version === "v0";
  const toTool = ([kind, what, n]: Call): [string, unknown] => {
    if (kind === "read") return ["read_file", v0 ? { path: what } : { path: what, offset: null, limit: null }];
    if (kind === "grep") return ["grep_files", { pattern: what, glob: "**/*.ts" }];
    if (kind === "edit") return ["edit_file", { path: what, old_string: "// slot", new_string: `// edit ${n}\n// slot` }];
    return [v0 ? "run_shell_command" : "run_command", v0 ? { command: what } : { command: what, timeout_seconds: null }];
  };
  const isSummary = (r: any) => r.tool_choice === "none" || !r.tools;
  let summaries = 0;
  let todo: Call[] = [];
  const api = new FakeApi((request) => {
    if (isSummary(request)) {
      summaries++;
      return { items: say("What was done so far. ".repeat(60)) };
    }
    const call = todo.shift();
    return { items: call ? use(toTool(call)) : say("Done, and this is what I changed. ".repeat(5)) };
  });
  const url = await api.start();
  let failed = "";
  try {
    const send = v0 ? await startV0(url, root, threshold) : await startV1(url, root, threshold);
    for (const turn of scenario.turns) {
      todo = [...turn];
      await send.message("Please go on with the next part of the work.");
    }
    await send.close();
  } catch (err) {
    failed = (err as Error).message.slice(0, 90);
  }
  api.stop();
  process.chdir("/");
  rmSync(root, { recursive: true, force: true });
  const sum = (pick: (u: { input: number; cached: number }) => number) => api.usage.reduce((total, u) => total + pick(u), 0);
  return {
    tokens: sum((u) => u.input),
    cached: sum((u) => u.cached),
    requests: api.requests.length,
    summaries,
    largest: Math.max(0, ...api.usage.map((u) => u.input)),
    failed,
  };
}

async function startV1(url: string, root: string, contextTokens: number) {
  const { Engine } = await import("../src/engine.js");
  const engine = await Engine.start({
    root,
    ask: async () => "yes",
    model: { baseURL: url, apiKey: "none", model: "fake" },
    settings: { contextTokens, maxSteps: 500, sandbox: { enabled: false, allowedDomains: [], allowRead: [], allowWrite: [] } },
  });
  return { message: (text: string) => engine.send(text), close: () => engine.close() };
}

async function startV0(url: string, root: string, threshold: number) {
  Object.assign(process.env, { FOUNDRY_ENDPOINT: url, FOUNDRY_API_KEY: "none", FOUNDRY_DEPLOYMENT: "fake" });
  mkdirSync(join(root, ".harness"));
  writeFileSync(join(root, ".harness/settings.json"), JSON.stringify({ compactionThresholdTokens: threshold }));
  const { Engine } = await import(pathToFileURL(join(resolve(values.v0!), "src/engine.ts")).href);
  const engine = new Engine(false);
  await engine.init();
  const quiet = { onTextDelta() {}, onToolCallStart() {}, onToolResult() {}, onToolDenied() {}, onUsage() {}, onCompaction() {} };
  return { message: (text: string) => engine.sendMessage(text, async () => "y", quiet), close: () => engine.shutdown() };
}

if (values.one) {
  // One scenario in a process of its own: v0.1.0 keeps state for the whole process.
  const [index, version, threshold] = values.one.split(",") as [string, "v1" | "v0", string];
  console.log(JSON.stringify(await play(SCENARIOS[Number(index)]!, version, Number(threshold))));
  process.exit(0);
}

const here = new URL(import.meta.url).pathname;
const run = (index: number, version: string, threshold: number): Row =>
  JSON.parse(
    execFileSync(process.execPath, ["--import", import.meta.resolve("tsx"), here, "--one", `${index},${version},${threshold}`, ...(values.v0 ? ["--v0", resolve(values.v0)] : [])], {
      encoding: "utf-8",
      maxBuffer: 1e8,
    }),
  );

const versions: [label: string, version: string, threshold: number][] = [
  ...(values.v0 ? ([["v0.1.0, its default (800)", "v0", 800], [`v0.1.0, same budget (${BUDGET})`, "v0", BUDGET]] as [string, string, number][]) : []),
  [`1.0, budget ${BUDGET}`, "v1", BUDGET],
];

// A cached token costs about a tenth of a new one at the large providers. The real factor differs by model.
const CACHED_PRICE = 0.1;
const cost = (r: Row) => r.tokens - r.cached + r.cached * CACHED_PRICE;
const n = (x: number) => Math.round(x).toLocaleString("en-US");

for (const [label, version, threshold] of versions) {
  const rows = SCENARIOS.map((_, i) => run(i, version, threshold));
  console.log(`\n### ${label}\n`);
  console.log("| Session | Requests | Summaries | Tokens sent | From the cache | Cost in new tokens | Largest request |\n|---|---|---|---|---|---|---|");
  rows.forEach((r, i) =>
    console.log(`| ${SCENARIOS[i]!.name} | ${r.requests} | ${r.summaries} | ${n(r.tokens)} | ${r.tokens ? Math.round((100 * r.cached) / r.tokens) : 0}% | ${n(cost(r))} | ${n(r.largest)} |${r.failed ? ` stopped: ${r.failed}` : ""}`),
  );
  const without = rows.filter((_, i) => SCENARIOS[i]!.name !== "one huge log").reduce((sum, r) => sum + cost(r), 0);
  const total = rows.reduce((a, r) => ({ tokens: a.tokens + r.tokens, cached: a.cached + r.cached, requests: a.requests + r.requests, summaries: a.summaries + r.summaries, cost: a.cost + cost(r) }), { tokens: 0, cached: 0, requests: 0, summaries: 0, cost: 0 });
  console.log(`| **All** | ${total.requests} | ${total.summaries} | ${n(total.tokens)} | ${Math.round((100 * total.cached) / total.tokens)}% | **${n(total.cost)}** | ${n(Math.max(...rows.map((r) => r.largest)))} |`);
  console.log(`\nWithout the huge log: ${n(without)}`);
}

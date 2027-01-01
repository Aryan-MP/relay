// What does it cost to keep a long session inside its budget?
//
// Ten scripted sessions run through the real engine, the real tools and the
// real API client. Only the model is replaced: it always asks for the same
// tool calls. So every difference comes from Relay. The prompt cache is
// simulated (test/fake-api.ts) and a token is four characters.
//
// With --look-back 4, every fourth step the model first needs a file that it
// read a few files ago. If Relay has cleared or summarized it by then, the
// model reads it again. That is the price of forgetting.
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

const { values } = parseArgs({ options: { v0: { type: "string" }, one: { type: "string" }, "look-back": { type: "string", default: "0" } } });
const BUDGET = 32_000;
const LOOK_BACK = Number(values["look-back"]);
const FILES_AGO = 5;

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
  cleared: number;
  readAgain: number;
  output: number;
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
  const readSoFar: string[] = [];
  let steps = 0;
  let readAgain = 0;
  /** The start of a file as read_file shows it, which is in the request only as long as the output is. */
  const isThere = (request: any, file: string) => {
    const calls = new Map(request.input.filter((i: any) => i.type === "function_call" && i.name === "read_file").map((i: any) => [i.call_id, JSON.parse(i.arguments).path]));
    return request.input.some((i: any) => i.type === "function_call_output" && calls.get(i.call_id) === file && i.output.startsWith("1\t"));
  };
  const api = new FakeApi((request) => {
    if (isSummary(request)) {
      summaries++;
      return { items: say("What was done so far. ".repeat(60)) };
    }
    const old = readSoFar.at(-FILES_AGO);
    if (LOOK_BACK && ++steps % LOOK_BACK === 0 && old && !isThere(request, old)) {
      readAgain++;
      return { items: use(toTool(["read", old])) };
    }
    const call = todo.shift();
    if (call?.[0] === "read") readSoFar.push(call[1]);
    return { items: call ? use(toTool(call)) : say("Done, and this is what I changed. ".repeat(5)) };
  });
  const url = await api.start();
  let failed = "";
  let cleared = 0;
  try {
    const send = v0 ? await startV0(url, root, threshold) : await startV1(url, root, threshold, (n) => (cleared += n));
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
  const sum = (pick: (u: FakeApi["usage"][number]) => number) => api.usage.reduce((total, u) => total + pick(u), 0);
  return {
    tokens: sum((u) => u.input),
    cached: sum((u) => u.cached),
    requests: api.requests.length,
    summaries,
    cleared,
    readAgain,
    output: sum((u) => u.output),
    largest: Math.max(0, ...api.usage.map((u) => u.input)),
    failed,
  };
}

async function startV1(url: string, root: string, contextTokens: number, onCleared: (outputs: number) => void) {
  const { Engine } = await import("../src/engine.js");
  const home = mkdtempSync(join(tmpdir(), "relay-bench-home-"));
  const engine = await Engine.start({
    root,
    home,
    on: (event) => event.type === "cleared" && onCleared(event.outputs),
    ask: async () => "yes",
    model: { baseURL: url, apiKey: "none", model: "fake" },
    settings: { contextTokens, maxSteps: 500, sandbox: { enabled: false, allowedDomains: [], allowRead: [], allowWrite: [] } },
  });
  return { message: (text: string) => engine.send(text), close: () => engine.close().then(() => rmSync(home, { recursive: true })) };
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
    execFileSync(process.execPath, ["--import", import.meta.resolve("tsx"), here, "--one", `${index},${version},${threshold}`, "--look-back", String(LOOK_BACK), ...(values.v0 ? ["--v0", resolve(values.v0)] : [])], {
      encoding: "utf-8",
      maxBuffer: 1e8,
    }),
  );

const versions: [label: string, version: string, threshold: number][] = [
  ...(values.v0 ? ([["v0.1.0, its default (800)", "v0", 800], [`v0.1.0, same budget (${BUDGET})`, "v0", BUDGET]] as [string, string, number][]) : []),
  [`1.0, budget ${BUDGET}`, "v1", BUDGET],
];

// At the large providers a cached token costs about a tenth of a new one, and
// a written token about five times as much. The real factors differ by model.
const CACHED_PRICE = 0.1;
const OUTPUT_PRICE = 5;
const cost = (r: Row) => r.tokens - r.cached + r.cached * CACHED_PRICE + r.output * OUTPUT_PRICE;
const n = (x: number) => Math.round(x).toLocaleString("en-US");

const line = (name: string, rows: Row[]) => {
  const sum = (pick: (r: Row) => number) => rows.reduce((total, r) => total + pick(r), 0);
  const cells = [
    sum((r) => r.requests), sum((r) => r.summaries), sum((r) => r.cleared), ...(LOOK_BACK ? [sum((r) => r.readAgain)] : []),
    n(sum((r) => r.tokens)), `${Math.round((100 * sum((r) => r.cached)) / sum((r) => r.tokens))}%`, n(sum((r) => r.output)),
    n(Math.max(...rows.map((r) => r.largest))), `**${n(sum(cost))}**`,
  ];
  return `| ${name} | ${cells.join(" | ")} |${rows.map((r) => r.failed && ` stopped: ${r.failed}`).join("")}`;
};
const columns = ["Session", "Requests", "Summaries", "Outputs cleared", ...(LOOK_BACK ? ["Files read again"] : []), "Tokens sent", "From the cache", "Tokens written", "Largest request", "Cost in new tokens"];

for (const [label, version, threshold] of versions) {
  const rows = SCENARIOS.map((_, i) => run(i, version, threshold));
  console.log(`\n### ${label}${LOOK_BACK ? `, looking back every ${LOOK_BACK} steps` : ""}\n`);
  console.log(`| ${columns.join(" | ")} |\n|${columns.map(() => "---").join("|")}|`);
  rows.forEach((row, i) => console.log(line(SCENARIOS[i]!.name, [row])));
  console.log(line("All", rows));
  console.log(line("All, without the huge log", rows.filter((_, i) => SCENARIOS[i]!.name !== "one huge log")));
}

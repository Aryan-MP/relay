import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { cleanEnv } from "../env.js";
import type { Sandbox } from "../sandbox.js";
import { ToolError, type Tool } from "./types.js";

const DEFAULT_SECONDS = 120;
const MAX_SECONDS = 600;
const MAX_BYTES = 10 * 1024 * 1024; // against runaway output; what the model sees is limited later
const GRACE_MS = 300;

const running = new Set<ChildProcess>();
process.on("exit", () => running.forEach(killTree));

/** All processes below this one, also those that moved to a group of their own. */
function descendants(pid: number): number[] {
  const table = spawnSync("ps", ["-axo", "pid=,ppid="], { encoding: "utf-8" }).stdout ?? "";
  const children = new Map<number, number[]>();
  for (const line of table.split("\n")) {
    const [child, parent] = line.trim().split(/\s+/).map(Number);
    if (child && parent) children.set(parent, [...(children.get(parent) ?? []), child]);
  }
  const all: number[] = [];
  for (let next = children.get(pid) ?? []; next.length; next = next.flatMap((p) => children.get(p) ?? [])) all.push(...next);
  return all;
}

function killTree(child: ChildProcess) {
  if (child.pid === undefined) return;
  for (const pid of [...(child.exitCode === null ? descendants(child.pid) : []), -child.pid]) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  }
}

export interface ShellOptions {
  cwd: string;
  signal?: AbortSignal;
  sandbox?: Sandbox | null;
  passEnv?: string[];
  timeoutMs?: number;
  maxBytes?: number;
}

export async function runShell(command: string, options: ShellOptions): Promise<string> {
  const { cwd, signal, sandbox, passEnv, timeoutMs = DEFAULT_SECONDS * 1000, maxBytes = MAX_BYTES } = options;
  const wrapped = sandbox ? await sandbox.wrap(command) : command;
  if (signal?.aborted) {
    sandbox?.done();
    throw new ToolError("cancelled before it ran");
  }

  return new Promise((resolve, reject) => {
    const child = spawn(wrapped, { shell: true, cwd, env: cleanEnv(passEnv), detached: true, stdio: ["ignore", "pipe", "pipe"] });
    running.add(child);

    const chunks: Buffer[] = [];
    let size = 0;
    let stopped = "";
    let ended = false;

    const finish = (problem: string) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      // What the command left running in the background ends with it.
      killTree(child);
      running.delete(child);
      child.stdout.destroy();
      child.stderr.destroy();
      sandbox?.done();
      const output = Buffer.concat(chunks).toString("utf-8");
      if (problem) reject(new ToolError(`${problem}\n${output}`));
      else resolve(output || "(no output)");
    };
    const stop = (reason: string) => {
      if (stopped) return;
      stopped = reason;
      killTree(child);
      // A program that got away can hold the output open. Don't wait for it.
      setTimeout(() => finish(stopped), GRACE_MS);
    };
    const cancel = () => stop("cancelled by the user; the command was stopped");
    signal?.addEventListener("abort", cancel);
    const timer = setTimeout(() => stop(`the command was stopped after ${timeoutMs / 1000} seconds`), timeoutMs);

    const collect = (chunk: Buffer) => {
      if (size < maxBytes) chunks.push(chunk.subarray(0, maxBytes - size));
      size += chunk.length;
      if (size > maxBytes) stop(`the command was stopped because it printed more than ${maxBytes} bytes`);
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    child.on("error", (err) => finish(err.message));

    const end = (code: number | null, killedBy: string | null) =>
      finish(stopped || (code === 0 ? "" : killedBy ? `the command was killed by ${killedBy}` : `exit code ${code}`));
    child.on("close", end);
    child.on("exit", (code, killedBy) => setTimeout(() => end(code, killedBy), GRACE_MS));
  });
}

export const shellTool: Tool = {
  name: "run_command",
  description:
    "Runs a shell command in the project folder. Programs it leaves in the background are stopped when it ends. " +
    "It usually runs in a sandbox: no network, no writing outside the project, and the home folder is empty.",
  parameters: {
    type: "object",
    properties: {
      command: { type: "string", description: "The command." },
      timeout_seconds: { type: ["integer", "null"], description: `Most seconds it may take, up to ${MAX_SECONDS}. Null for ${DEFAULT_SECONDS}.` },
    },
    required: ["command", "timeout_seconds"],
    additionalProperties: false,
  },
  strict: true,
  access: (_args, { sandbox }) =>
    sandbox ? { kind: "sandboxed" } : { kind: "ask", why: "there is NO sandbox: it can do everything you can", everyTime: true },
  execute: ({ command, timeout_seconds }, { root, signal, sandbox, passEnv }) =>
    runShell(command, {
      cwd: root,
      signal,
      sandbox,
      passEnv,
      timeoutMs: Math.min(Math.max(1, timeout_seconds ?? DEFAULT_SECONDS), MAX_SECONDS) * 1000,
    }),
};

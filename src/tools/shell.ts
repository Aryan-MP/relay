import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cleanEnv } from "../env.js";
import type { Sandbox } from "../sandbox.js";
import { ToolError, type Tool } from "./types.js";

const DEFAULT_SECONDS = 120;
const MAX_SECONDS = 600;
const MAX_BYTES = 10 * 1024 * 1024; // against runaway output; what the model sees is limited later
const GRACE_MS = 300;

/** Commands that run now, and the mark that each one's programs carry in their environment. */
const running = new Map<ChildProcess, string>();
process.on("exit", () => running.forEach((mark, child) => killAll(child, mark)));

/** Every process: its number, its parent, and its command line, with its environment behind it if asked. */
function processes(withEnv: boolean) {
  const table = spawnSync("ps", [withEnv ? "axeww" : "axww", "-o", "pid=,ppid=,command="], { encoding: "utf-8", maxBuffer: 64 * 1024 * 1024 }).stdout ?? "";
  const rows = table.split("\n").flatMap((line) => {
    const [, pid, parent, text] = /^\s*(\d+)\s+(\d+)\s(.*)$/.exec(line) ?? [];
    return pid ? [[Number(pid), { parent: Number(parent), text: text! }] as const] : [];
  });
  return new Map(rows);
}

/**
 * Stops a command and what it started. Three ways to find those programs,
 * because each one misses some: the process group, the parents, and a mark in
 * the environment, which a program keeps when it leaves both. On macOS a
 * program can still get away, by hiding or by being part of macOS itself.
 * It stays in the sandbox.
 */
function killAll(child: ChildProcess, mark: string) {
  if (child.pid === undefined) return;
  const pids = new Set([-child.pid]);
  const plain = processes(false);
  const all = processes(true);
  for (const [pid, { text }] of all) {
    // Only the environment counts. A command can put its mark in a file name, and then your editor has it as an argument.
    const line = plain.get(pid)?.text;
    if (line !== undefined && text.startsWith(line) && text.slice(line.length).split(" ").includes(mark)) pids.add(pid);
  }
  for (const pid of all.keys()) {
    for (let up = all.get(pid)?.parent, i = 0; up && i < 100; up = all.get(up)?.parent, i++) if (up === child.pid || pids.has(up)) pids.add(pid);
  }
  for (const pid of pids) {
    if (pid === process.pid) continue;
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
    const mark = `RELAY_COMMAND=${randomUUID()}`;
    const env = { ...cleanEnv(passEnv), RELAY_COMMAND: mark.split("=")[1] };
    const child = spawn(wrapped, { shell: true, cwd, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    running.set(child, mark);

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
      killAll(child, mark);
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
      killAll(child, mark);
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

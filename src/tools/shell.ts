import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import type { ToolDef } from "./types.js";

const TIMEOUT_MS = 10_000;
const MAX_BYTES = 1024 * 1024; // 1MB, caps runaway output, not just runaway time.

const running = new Set<ChildProcess>();
process.on("exit", () => running.forEach(killTree));

// Killing only the shell would leave the programs it started running. On
// POSIX the command gets its own process group, so the group can be killed.
// A program that moves itself to a new session (setsid) still escapes.
function killTree(child: ChildProcess) {
  if (child.pid === undefined) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"]);
    return;
  }
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    // Already gone.
  }
}

export function runShell(command: string, { timeoutMs = TIMEOUT_MS, maxBytes = MAX_BYTES } = {}): Promise<string> {
  return new Promise((resolve) => {
    const child = spawn(command, {
      shell: true,
      cwd: process.cwd(),
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
    running.add(child);

    const chunks: Buffer[] = [];
    let size = 0;
    let stopped = "";
    const stop = (reason: string) => {
      stopped ||= reason;
      killTree(child);
    };
    const timer = setTimeout(() => stop(`command timed out after ${timeoutMs}ms and was killed`), timeoutMs);

    // stdout and stderr go into one list, in the order they arrive.
    const collect = (chunk: Buffer) => {
      if (size < maxBytes) chunks.push(chunk.subarray(0, maxBytes - size));
      size += chunk.length;
      if (size > maxBytes) stop(`output exceeded ${maxBytes} bytes and the command was killed`);
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);

    const finish = (error: string) => {
      clearTimeout(timer);
      running.delete(child);
      const output = Buffer.concat(chunks).toString("utf-8");
      resolve(error ? `error: ${error}\n${output}` : output || "(no output)");
    };
    child.on("error", (err) => finish(err.message));
    child.on("close", (code, signal) => {
      if (stopped) finish(stopped);
      else if (code !== 0) finish(signal ? `command was killed by ${signal}` : `command exited with code ${code}`);
      else finish("");
    });
  });
}

export const runShellCommandTool: ToolDef = {
  name: "run_shell_command",
  description:
    "Executes a shell command in the project root and returns its stdout/stderr. Killed automatically if it runs too long.",
  parameters: {
    type: "object",
    properties: {
      command: { type: "string", description: "The shell command to run." },
    },
    required: ["command"],
    additionalProperties: false,
  },
  strict: true,
  // Not readOnly: a shell command can do anything, so it always goes
  // through the permission prompt. Note this only fixes the process's
  // *cwd*. It does nothing to stop `cd C:\` or an absolute path inside
  // the command itself. That's the real, honest limit of sandboxing on
  // plain Windows without a container.
  execute({ command }: { command: string }) {
    return runShell(command);
  },
};

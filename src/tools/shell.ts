import { execSync } from "node:child_process";
import type { ToolDef } from "./types.js";

const TIMEOUT_MS = 10_000;
const MAX_BUFFER = 1024 * 1024; // 1MB — caps runaway output, not just runaway time.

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
  // *cwd* — it does nothing to stop `cd C:\` or an absolute path inside
  // the command itself. That's the real, honest limit of sandboxing on
  // plain Windows without a container.
  execute({ command }: { command: string }) {
    try {
      const output = execSync(command, {
        cwd: process.cwd(),
        encoding: "utf-8",
        timeout: TIMEOUT_MS,
        maxBuffer: MAX_BUFFER,
      });
      return output || "(no output)";
    } catch (err: any) {
      // On Windows, execSync's timeout surfaces as err.code === "ETIMEDOUT"
      // with err.signal === "SIGTERM" but err.killed left undefined — not
      // the (err.killed === true) pattern POSIX docs suggest checking.
      if (err.code === "ETIMEDOUT" || err.signal === "SIGTERM") {
        return `error: command timed out after ${TIMEOUT_MS}ms and was killed`;
      }
      return `error: ${err.message}\n${err.stdout ?? ""}${err.stderr ?? ""}`;
    }
  },
};

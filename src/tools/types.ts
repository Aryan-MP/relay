import type { Sandbox } from "../sandbox.js";

export interface ToolContext {
  /** The project folder, with links resolved. */
  root: string;
  signal: AbortSignal;
  callId: string;
  sandbox: Sandbox | null;
  passEnv: string[];
}

/** How much a call can do. "free" runs without a question. */
export type Access =
  | { kind: "free" }
  /** Changes a file in the project. */
  | { kind: "edit" }
  /** Runs inside the sandbox. */
  | { kind: "sandboxed" }
  /** Needs a person, every time if `everyTime` is set. */
  | { kind: "ask"; why: string; everyTime?: boolean };

export interface Tool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  strict: boolean;
  access(args: any, context: ToolContext): Access;
  execute(args: any, context: ToolContext): string | Promise<string>;
}

/** A failure that the model should read and react to. */
export class ToolError extends Error {}

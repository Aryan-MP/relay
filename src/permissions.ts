import type { Access } from "./tools/types.js";

export type Answer = "yes" | "always" | "no";

export interface Question {
  tool: string;
  args: unknown;
  why: string;
  /** False if "always" isn't on offer. */
  canAlways: boolean;
}

/** Asks a person. Null when there is nobody to ask. */
export type Asker = ((question: Question, signal: AbortSignal) => Promise<Answer>) | null;

/**
 * "ask": a person approves every change and command.
 * "auto": changes in the project and sandboxed commands run by themselves. The rest still asks.
 */
export type Mode = "ask" | "auto";

export class Permissions {
  private readonly always: Set<string>;

  constructor(
    private readonly mode: Mode,
    private readonly ask: Asker,
    allowed: string[] = [],
  ) {
    this.always = new Set(allowed);
  }

  /** Null if the call may run, or else the reason why not. */
  async refuse(tool: string, args: unknown, access: Access, signal: AbortSignal): Promise<string | null> {
    if (access.kind === "free") return null;
    const everyTime = access.kind === "ask" && access.everyTime === true;
    if (!everyTime && this.always.has(tool)) return null;
    if (this.mode === "auto" && (access.kind === "edit" || access.kind === "sandboxed")) return null;

    const why = access.kind === "ask" ? access.why : access.kind === "edit" ? "it changes a file" : "it runs a command, in the sandbox";
    if (!this.ask) return `not allowed: ${why}, and there is nobody to ask`;
    const answer = await this.ask({ tool, args, why, canAlways: !everyTime }, signal);
    if (answer === "always" && !everyTime) this.always.add(tool);
    return answer === "no" ? "the user said no" : null;
  }
}

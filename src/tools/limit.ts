import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ToolContext } from "./types.js";

/** About 8,000 tokens. Whatever a tool returns stays in every later request, so this is the most that matters. */
export const MAX_OUTPUT = 30_000;
export const OUTPUT = "output:";

/** Keeps the start and the end. The full text goes to a file that the model can read in parts. */
export function limitOutput(text: string, { outputs, callId, maxOutput }: Pick<ToolContext, "outputs" | "callId" | "maxOutput">): string {
  if (text.length <= maxOutput) return text;
  const name = `${callId.replace(/[^\w-]/g, "_").slice(0, 80)}.txt`;
  writeFileSync(join(outputs, name), text, { mode: 0o600 });
  const half = Math.floor(maxOutput / 2);
  const note = `[${text.length - 2 * half} characters left out. All ${text.length} are in ${OUTPUT}${name}: read_file shows a part, grep_files searches it.]`;
  return `${text.slice(0, half)}\n\n${note}\n\n${text.slice(-half)}`;
}

/** A path from the model: in the project, or one of the saved outputs. */
export const place = (path: string, { root, outputs }: ToolContext) =>
  path.startsWith(OUTPUT) ? { base: outputs, path: path.slice(OUTPUT.length) } : { base: root, path };

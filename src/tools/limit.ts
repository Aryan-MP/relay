import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { relayDir } from "../journal.js";

/** About 8,000 tokens. Whatever a tool returns stays in every later request, so this is the most that matters. */
export const MAX_OUTPUT = 30_000;

/** Keeps the start and the end. The full text goes to a file that the model can read in parts. */
export function limitOutput(text: string, root: string, callId: string): string {
  if (text.length <= MAX_OUTPUT) return text;
  const name = `${callId.replace(/[^\w-]/g, "_").slice(0, 80)}.txt`;
  writeFileSync(join(relayDir(root, "outputs"), name), text, { mode: 0o600 });
  const half = MAX_OUTPUT / 2;
  const note = `[${text.length - MAX_OUTPUT} characters left out. All ${text.length} are in .relay/outputs/${name}: read_file shows a part, grep_files searches it.]`;
  return `${text.slice(0, half)}\n\n${note}\n\n${text.slice(-half)}`;
}

import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { Item } from "./types.js";

type Entry =
  | { type: "start"; id: string; at: string; version: 1 }
  | { type: "items"; items: Item[] }
  /** Written before a tool runs. Without a result after it, nobody knows if the tool finished. */
  | { type: "running"; call_id: string }
  /** The history was shortened. The entries above it keep the original. */
  | { type: "rewrite"; history: Item[]; reason: "cleared" | "summarized" };

const INTERRUPTED =
  "error: Relay stopped while this was running. It may or may not have taken effect. Check the current state before you do it again.";
const NOT_STARTED = "error: Relay stopped before this ran. It had no effect.";

/** The project's .relay folder, which git is told to leave alone. */
export function relayDir(root: string, name: "sessions" | "outputs"): string {
  const dir = join(root, ".relay", name);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const ignore = join(root, ".relay", ".gitignore");
  if (!existsSync(ignore)) writeFileSync(ignore, "sessions/\noutputs/\n");
  return dir;
}

/**
 * The conversation on disk: one JSON object per line, only ever added to.
 * Each step is saved the moment it happens, so a crash costs at most the line
 * being written, and a long session doesn't rewrite the whole file every time.
 */
export class Journal {
  private constructor(
    private readonly path: string,
    readonly history: Item[],
    readonly resumed: boolean,
  ) {}

  get id(): string {
    return basename(this.path, ".jsonl");
  }

  static create(root: string): Journal {
    const now = new Date();
    const id = `${now.toISOString().replace(/[:.]/g, "-")}-${process.pid}`;
    const journal = new Journal(join(relayDir(root, "sessions"), `${id}.jsonl`), [], false);
    journal.write({ type: "start", id, at: now.toISOString(), version: 1 });
    return journal;
  }

  /** The latest session that can be read, or null. */
  static latest(root: string): Journal | null {
    const dir = relayDir(root, "sessions");
    const files = readdirSync(dir)
      .filter((f) => f.endsWith(".jsonl"))
      .map((f) => join(dir, f))
      .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
    for (const path of files) {
      const journal = Journal.open(path);
      if (journal) return journal;
    }
    return null;
  }

  private static open(path: string): Journal | null {
    const bytes = readFileSync(path);
    const history: Item[] = [];
    const started = new Set<string>();
    let good = 0;
    while (good < bytes.length) {
      const end = bytes.indexOf(10, good);
      if (end < 0) break;
      try {
        const entry = JSON.parse(bytes.subarray(good, end).toString("utf-8")) as Entry;
        if (good === 0 && entry.type !== "start") return null;
        if (entry.type === "items") history.push(...entry.items);
        if (entry.type === "running") started.add(entry.call_id);
        if (entry.type === "rewrite") history.splice(0, history.length, ...entry.history);
      } catch {
        break;
      }
      good = end + 1;
    }
    if (good === 0) return null;
    // Cut off a half-written last line, or the next entry would be glued to it.
    if (good < bytes.length) truncateSync(path, good);

    const journal = new Journal(path, history, true);
    const answered = new Set(history.filter((i) => i.type === "function_call_output").map((i) => i.call_id));
    const open = history.filter((i) => i.type === "function_call" && !answered.has(i.call_id));
    // The API rejects a call without a result, and the model must know what it can't rely on.
    if (open.length) {
      journal.add(
        ...open.map((call) => ({
          type: "function_call_output",
          call_id: call.call_id,
          output: started.has(call.call_id) ? INTERRUPTED : NOT_STARTED,
        })),
      );
    }
    return journal;
  }

  add(...items: Item[]): void {
    this.write({ type: "items", items });
    this.history.push(...items);
  }

  running(callId: string): void {
    this.write({ type: "running", call_id: callId });
  }

  rewrite(history: Item[], reason: "cleared" | "summarized"): void {
    this.write({ type: "rewrite", history, reason });
    this.history.splice(0, this.history.length, ...history);
  }

  private write(entry: Entry): void {
    appendFileSync(this.path, JSON.stringify(entry) + "\n", { mode: 0o600 });
  }
}

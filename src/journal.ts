import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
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

/**
 * Where Relay keeps what belongs to a project: in your home folder, not in the
 * project. A project that somebody sends you could bring its own "sessions".
 */
export function dataDir(root: string, name: "sessions" | "outputs", home = homedir()): string {
  const id = `${basename(root).replace(/[^\w-]/g, "_").slice(0, 40)}-${createHash("sha256").update(root).digest("hex").slice(0, 12)}`;
  const dir = join(home, ".relay", "projects", id, name);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return realpathSync(dir); // ~/.relay can be a link
}

const BUSY = 5;

/**
 * Two Relays in one session would answer the same call twice. SQLite is here
 * only for its lock, which the system releases when a process dies, however it
 * dies. A file with a process number in it needs guesses about old numbers.
 * The lock also goes when nothing refers to the journal any more, so keep it.
 */
function lock(path: string): DatabaseSync {
  const db = new DatabaseSync(`${path}.lock`, { timeout: 500 }); // two at the same moment: one of them has to wait, or both give up
  try {
    db.exec("PRAGMA journal_mode = MEMORY; BEGIN EXCLUSIVE");
    return db;
  } catch (err) {
    db.close();
    if ((err as { errcode?: number }).errcode === BUSY) throw new Error("This session is still open in another Relay.");
    throw err;
  }
}

/** What a session file says, or null if it isn't one. */
function parse(text: string): { history: Item[]; started: string[] } | null {
  const history: Item[] = [];
  const started: string[] = [];
  let valid = false;
  for (const line of text.split("\n")) {
    let entry: Entry;
    try {
      entry = JSON.parse(line);
    } catch {
      // A write that stopped halfway. What it held was never part of the conversation.
      continue;
    }
    if (entry?.type === "start") valid = true;
    if (entry?.type === "items") history.push(...entry.items);
    if (entry?.type === "running") started.push(entry.call_id);
    if (entry?.type === "rewrite") history.splice(0, history.length, ...entry.history);
  }
  return valid ? { history, started } : null;
}

/**
 * The conversation on disk: one JSON object per line, only ever added to.
 * Each step is saved the moment it happens, so a crash costs at most the line
 * being written, and a long session doesn't rewrite the whole file every time.
 */
export class Journal {
  private readonly started = new Set<string>();
  /** The last write may have stopped halfway. */
  private torn = false;

  private constructor(
    private readonly path: string,
    private readonly lock: DatabaseSync,
    readonly history: Item[],
    readonly resumed: boolean,
  ) {}

  get id(): string {
    return basename(this.path, ".jsonl");
  }

  static create(dir: string): Journal {
    const now = new Date();
    const id = `${now.toISOString().replace(/[:.]/g, "-")}-${process.pid}`;
    const path = join(dir, `${id}.jsonl`);
    const journal = new Journal(path, lock(path), [], false);
    journal.write({ type: "start", id, at: now.toISOString(), version: 1 });
    return journal;
  }

  /** The latest session in which somebody said something, or null. */
  static latest(dir: string): Journal | null {
    const files = readdirSync(dir)
      .filter((f) => f.endsWith(".jsonl"))
      .map((f) => join(dir, f))
      .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
    const path = files.find((file) => parse(readFileSync(file, "utf-8"))?.history.some((item) => item.role === "user"));
    return path ? Journal.open(path) : null;
  }

  private static open(path: string): Journal {
    const held = lock(path);
    const text = readFileSync(path, "utf-8"); // again: until now another Relay could write to it
    const { history, started } = parse(text)!;
    const journal = new Journal(path, held, history, true);
    journal.torn = !text.endsWith("\n");
    for (const id of started) journal.started.add(id);
    journal.settle();
    return journal;
  }

  /**
   * Answers every call that has no result, which is what a crash or a full
   * disk leaves behind. The API rejects a history with an open call, and the
   * model must know what it can't rely on.
   */
  settle(): void {
    const answered = new Set(this.history.filter((i) => i.type === "function_call_output").map((i) => i.call_id));
    const open = this.history.filter((i) => i.type === "function_call" && !answered.has(i.call_id));
    if (!open.length) return;
    this.add(
      ...open.map((call) => ({
        type: "function_call_output",
        call_id: call.call_id,
        output: this.started.has(call.call_id) ? INTERRUPTED : NOT_STARTED,
      })),
    );
  }

  add(...items: Item[]): void {
    if (!items.length) return;
    this.write({ type: "items", items });
    this.history.push(...items);
  }

  running(callId: string): void {
    this.write({ type: "running", call_id: callId });
    this.started.add(callId);
  }

  rewrite(history: Item[], reason: "cleared" | "summarized"): void {
    this.write({ type: "rewrite", history, reason });
    this.history.splice(0, this.history.length, ...history);
  }

  private write(entry: Entry): void {
    const line = `${this.torn ? "\n" : ""}${JSON.stringify(entry)}\n`;
    this.torn = true;
    appendFileSync(this.path, line, { mode: 0o600 });
    this.torn = false;
  }

  /** The lock file stays. Removing it could take it away from a Relay that is just opening it. */
  close(): void {
    if (this.lock.isOpen) this.lock.close();
  }
}

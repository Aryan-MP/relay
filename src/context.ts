import type { Item } from "./types.js";

// Providers charge much less for the part of a request that starts exactly like
// an earlier one (the prompt cache). Changing an old item breaks that from the
// item on. So history is only added to, and when it has to shrink, it shrinks
// rarely and by a lot, instead of a little on every step.
const CLEAR_AT = 0.6; // start clearing old tool outputs at this share of the budget
const CLEAR_WORTH = 0.15; // ...if that frees at least this share
const SUMMARIZE_AT = 0.85;
const KEEP_RECENT = 0.2; // newest part that clearing leaves alone
const KEEP_TAIL = 0.1; // newest part that a summary leaves alone
const KEEP_USER = 0.05; // the user's own words, kept next to the summary
const MIN_WORDS = 200; // characters; less of a message than this says nothing

const CLEARED = "[cleared to save space:";
const SUMMARY = "[Summary of the work so far. Some of the user's messages may only be in here.]";

/** A rough count: about four characters per token. Only used for what the API hasn't counted yet. */
export const estimateTokens = (items: unknown): number => Math.ceil(JSON.stringify(items).length / 4);

/** The index where the newest items start that fit in `tokens`. */
function recentFrom(history: Item[], tokens: number): number {
  let from = history.length;
  let size = 0;
  while (from > 0 && (size += estimateTokens(history[from - 1])) <= tokens) from--;
  return from;
}

/** Replaces large old tool outputs with a note. The calls stay, so the model knows what it did. */
export function clearOldOutputs(history: Item[], keepTokens: number): { history: Item[]; outputs: number; freed: number } {
  // The results at the very end haven't been read by the model yet, whatever their size.
  const unread = history.findLastIndex((i) => i.type !== "function_call_output") + 1;
  const from = Math.min(unread, recentFrom(history, keepTokens));
  const calls = new Map(history.filter((i) => i.type === "function_call").map((i) => [i.call_id, i]));
  let outputs = 0;
  let freed = 0;
  const shorter = history.map((item, i) => {
    if (i >= from || item.type !== "function_call_output") return item;
    if (item.output.length < 400 || item.output.startsWith(CLEARED)) return item;
    const name = calls.get(item.call_id)?.name ?? "a tool";
    const cleared = { ...item, output: `${CLEARED} ${item.output.length} characters from ${name}. Call it again if you need them.]` };
    outputs++;
    freed += estimateTokens(item) - estimateTokens(cleared);
    return cleared;
  });
  return { history: shorter, outputs, freed };
}

/**
 * The API rejects a result without its call, and a call or message without the
 * reasoning that came right before it. A cut is safe where a step ends: after
 * the last result of a batch, or next to a message from the user.
 */
export function isSafeCut(history: Item[], at: number): boolean {
  if (at >= history.length) return true;
  const before = history[at - 1];
  const after = history[at]!;
  if (after.type === "function_call_output") return false;
  return !before || before.type === "function_call_output" || before.role === "user" || before.role === "developer" || after.role === "user";
}

const isUserText = (i: Item) => i.role === "user" && typeof i.content === "string" && !i.content.startsWith(SUMMARY);

/** The start and the end, because a long message often has the question at one of them. */
function shorten(text: string, max: number): string {
  if (text.length <= max) return text;
  const half = Math.floor((max - 50) / 2);
  const note = `\n[... ${text.length - 2 * half} characters left out ...]\n`;
  return (text.slice(0, half) + note + text.slice(-half)).toWellFormed();
}

/**
 * A summary can bend what the user asked for, so their own words stay next to
 * it: the first message, which is usually the task, and the newest ones.
 */
function userWords(old: Item[], room: number): Item[] {
  const [first, ...later] = old.filter(isUserText);
  if (!first || room < MIN_WORDS) return [];
  const keep = (item: Item, max: number) => ({ role: "user", content: shorten(item.content, max) });
  const task = keep(first, Math.max(MIN_WORDS, room / 4));
  let left = room - task.content.length;
  const newest: Item[] = [];
  for (const item of later.reverse()) {
    if (left < Math.min(MIN_WORDS, item.content.length)) break;
    const kept = keep(item, Math.min(left, Math.max(MIN_WORDS, room / 2)));
    left -= kept.content.length;
    newest.unshift(kept);
  }
  return [task, ...newest];
}

export function withSummary(history: Item[], summary: string, budget: number): { history: Item[]; replaced: number } {
  const start = history[0]?.role === "developer" ? 1 : 0;
  let cut = Math.max(start, recentFrom(history, budget * KEEP_TAIL));
  while (!isSafeCut(history, cut)) cut++;
  const old = history.slice(start, cut);
  const said = userWords(old, budget * KEEP_USER * 4);
  return {
    history: [...history.slice(0, start), ...said, { role: "user", content: `${SUMMARY}\n${summary}` }, ...history.slice(cut)],
    replaced: old.length,
  };
}

/** The newest steps that fit, for a model that can't take the whole conversation any more. */
export function newestPart(history: Item[], tokens: number): Item[] {
  const start = history[0]?.role === "developer" ? 1 : 0;
  let cut = Math.max(start, recentFrom(history, tokens));
  while (!isSafeCut(history, cut)) cut++;
  return [...history.slice(0, start), ...history.slice(cut)];
}

/** For a last step that is too large by itself: its results keep their start and end, `tokens` in total. */
export function shortenUnread(history: Item[], tokens: number): Item[] {
  const from = history.findLastIndex((i) => i.type !== "function_call_output") + 1;
  const max = Math.max(MIN_WORDS, Math.floor((tokens * 4) / (history.length - from)));
  return history.map((item, i) => (i < from ? item : { ...item, output: shorten(item.output, max) }));
}

export const SUMMARY_REQUEST =
  "Stop here and write a handover for the next person, who can't see this conversation. Include: what the user wants, " +
  "what was decided and why, which files were read or changed and what matters in them, what failed, and the next step. " +
  "Keep exact names, paths, numbers and error messages. Don't call tools.";

export type Plan = "nothing" | "clear" | "summarize";

/** Follows the size of the history: what the API counted last, plus an estimate for what came after. */
export class Budget {
  private counted = 0;
  private countedItems = 0;

  constructor(public limit: number) {}

  used(history: Item[]): number {
    return this.counted + estimateTokens(history.slice(this.countedItems));
  }

  /** The API has just counted everything in `history`, its own answer included. */
  record(history: Item[], tokens: number): void {
    this.counted = tokens;
    this.countedItems = history.length;
  }

  /** The history was made shorter: keep the API's count, minus what was taken out. */
  shrunk(before: Item[], after: Item[]): void {
    this.counted = Math.max(0, this.used(before) - (estimateTokens(before) - estimateTokens(after)));
    this.countedItems = after.length;
  }

  /** Tokens that can still be added without starting a summary. */
  room(history: Item[]): number {
    return this.limit * (SUMMARIZE_AT - 0.05) - this.used(history);
  }

  plan(history: Item[]): Plan {
    const used = this.used(history);
    if (used < this.limit * CLEAR_AT) return "nothing";
    const { freed } = this.clear(history);
    if (freed >= this.limit * CLEAR_WORTH && used - freed < this.limit * SUMMARIZE_AT) return "clear";
    return used >= this.limit * SUMMARIZE_AT ? "summarize" : "nothing";
  }

  clear(history: Item[], keep = this.limit * KEEP_RECENT) {
    return clearOldOutputs(history, keep);
  }
}

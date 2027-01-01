import type { Event } from "./types.js";

/**
 * Text from a model, a file or a command can hold codes that move the cursor
 * or hide words. In a question like "may I run this?" that is an attack, so
 * control and direction characters become visible.
 */
export const printable = (text: string): string =>
  text
    .replace(/\r\n/g, "\n")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}… (${text.length} characters)` : text);

/** One line that says what a call does. */
export function callLine(name: string, args: any): string {
  const what = args?.command ?? args?.path ?? (args?.pattern && args?.glob ? `${args.pattern} in ${args.glob}` : args?.pattern) ?? JSON.stringify(args);
  return cut(printable(`${name}  ${what}`).replaceAll("\n", " ⏎ "), 160);
}

/** Everything a person needs to see before they say yes. A command is never shortened. */
export function callDetails(name: string, args: any): string {
  if (typeof args?.command === "string") return printable(args.command);
  if (name === "edit_file") {
    const mark = (sign: string, text: string) => cut(text, 3_000).split("\n").map((line) => `${sign} ${line}`).join("\n");
    return printable(`${args.path}\n${mark("-", String(args.old_string))}\n${mark("+", String(args.new_string))}`);
  }
  if (name === "write_file") return printable(`${args.path}\n${cut(String(args.content), 3_000)}`);
  return printable(cut(JSON.stringify(args, null, 2), 3_000));
}

const k = (n: number) => (n < 10_000 ? String(n) : `${Math.round(n / 1000)}k`);

/** What happened, for people. Null for events that need no line. */
export function eventLine(event: Event): string | null {
  switch (event.type) {
    case "call":
      return `→ ${callLine(event.name, event.args)}`;
    case "result":
      return `${event.failed ? "✗" : "✓"} ${cut(printable(event.output.trim()).split("\n")[0]!, 120)}  (${event.ms} ms)`;
    case "denied":
      return `✗ ${event.name}: ${event.why}`;
    case "cleared":
      return `⟳ cleared ${event.outputs} old tool outputs: ${k(event.before)} → ${k(event.after)} tokens`;
    case "summarized":
      return `⟳ summarized ${event.items} items: ${k(event.before)} → ${k(event.after)} tokens`;
    case "retry":
      return `… ${printable(event.reason)}; trying again (${event.attempt})`;
    case "warning":
      return `! ${printable(event.text)}`;
    default:
      return null;
  }
}

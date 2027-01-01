import type { Event } from "./types.js";

/**
 * Text from a model, a file or a command can hold codes that move the cursor
 * or hide words. In a question like "may I run this?" that is an attack, so
 * control and direction characters become visible.
 */
export const printable = (text: string): string =>
  text
    .replace(/\r\n/g, "\n")
    // Control and format characters, and letters that are drawn as nothing. U+FE0F stays: it is part of many emoji.
    .replace(/(?![\n\t])[\p{Cc}\p{Cf}\u2028\u2029\u115f\u1160\u3164\uffa0\u2800\u034f\u17b4\u17b5\u180b-\u180d\u180f\ufe00-\ufe0e\u{e0100}-\u{e01ef}]/gu, (c) => `\\u{${c.codePointAt(0)!.toString(16)}}`);

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}… (${text.length} characters)` : text);

/** One line that says what a call does. */
export function callLine(name: string, args: any): string {
  const what = args?.command ?? args?.path ?? (args?.pattern && args?.glob ? `${args.pattern} in ${args.glob}` : args?.pattern) ?? JSON.stringify(args);
  return cut(printable(`${name}  ${what}`).replaceAll("\n", " ⏎ "), 160);
}

/** Everything a person needs to see before they say yes. Never shortened: what is left out is where a bad line would hide. */
export function callDetails(name: string, args: any): string {
  const mark = (sign: string, text: string) => text.split("\n").map((line) => `${sign} ${line}`).join("\n");
  if (name === "run_command") return printable(args.command);
  if (name === "edit_file") return printable(`${args.path}\n${mark("-", args.old_string)}\n${mark("+", args.new_string)}`);
  if (name === "write_file") return printable(`${args.path}\n${mark("+", args.content)}`);
  return printable(JSON.stringify(args, null, 2));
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

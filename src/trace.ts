import { openSync, writeSync } from "node:fs";
import type { Event, Listener } from "./types.js";

/**
 * A file with one JSON line per event, to see where time and tokens went.
 * It holds sizes and names of tools, not what was in files, commands, answers
 * or messages, so it can be shared. The full text is in the session file.
 */
export function traceTo(path: string): Listener {
  const fd = openSync(path, "w", 0o600); // kept open, so the agent can't break it by moving the folder
  const started = Date.now();
  let broken = false;
  return (event) => {
    if (event.type === "text" || broken) return;
    try {
      writeSync(fd, JSON.stringify({ at: Date.now() - started, ...withoutContent(event) }) + "\n");
    } catch (err) {
      broken = true;
      console.error(`relay: the trace stops here: ${(err as Error).message}`);
    }
  };
}

/** Every kind of event is listed, so a new one can't bring its text along unnoticed. */
function withoutContent(event: Exclude<Event, { type: "text" }>): object {
  switch (event.type) {
    case "call":
      return { type: event.type, id: event.id, name: event.name, argsSize: JSON.stringify(event.args).length };
    case "result":
      return { type: event.type, id: event.id, name: event.name, outputSize: event.output.length, ms: event.ms, failed: event.failed };
    case "denied":
      return { type: event.type, id: event.id, name: event.name };
    case "warning":
      return { type: event.type, size: event.text.length };
    case "retry":
      return { type: event.type, attempt: event.attempt };
    case "step":
    case "cleared":
    case "summarized":
      return event; // only numbers
  }
}

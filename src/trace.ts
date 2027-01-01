import { appendFileSync, writeFileSync } from "node:fs";
import type { Event, Listener } from "./types.js";

/**
 * A file with one JSON line per event, to see where time and tokens went.
 * It holds sizes and names, not what was in files, commands or answers, so it
 * can be shared. The full text is in the session file.
 */
export function traceTo(path: string): Listener {
  writeFileSync(path, "", { mode: 0o600 });
  const started = Date.now();
  return (event) => {
    if (event.type !== "text") appendFileSync(path, JSON.stringify({ at: Date.now() - started, ...withoutContent(event) }) + "\n");
  };
}

function withoutContent(event: Event): object {
  switch (event.type) {
    case "call":
      return { type: event.type, id: event.id, name: event.name, argsSize: JSON.stringify(event.args).length };
    case "result":
      return { type: event.type, id: event.id, name: event.name, outputSize: event.output.length, ms: event.ms, failed: event.failed };
    default:
      return event;
  }
}

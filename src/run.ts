import { Engine, type EngineOptions } from "./engine.js";
import { eventLine, printable } from "./show.js";
import type { Usage } from "./types.js";

/** One task without a person at the keyboard. The answer goes to stdout, the progress to stderr. */
export async function runOnce(task: string, options: EngineOptions, json: boolean): Promise<number> {
  const stop = new AbortController();
  for (const name of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.once(name, () => stop.abort());

  const usage: Usage = { input: 0, cached: 0, output: 0 };
  const engine = await Engine.start({
    ...options,
    on(event) {
      options.on?.(event);
      if (event.type === "step" || event.type === "summarized") {
        usage.input += event.usage.input;
        usage.cached += event.usage.cached;
        usage.output += event.usage.output;
      }
      const line = eventLine(event);
      if (line) console.error(line);
    },
  });
  try {
    const result = await engine.send(task, stop.signal);
    if (json) console.log(JSON.stringify({ ...result, usage, session: engine.session.id }));
    else if (result.text) console.log(printable(result.text));
    console.error(`${result.status} · ${result.steps} steps · ${usage.input} tokens in (${usage.cached} cached), ${usage.output} out`);
    return { done: 0, "cut-off": 1, "step-limit": 2, cancelled: 130 }[result.status];
  } finally {
    await engine.close();
  }
}

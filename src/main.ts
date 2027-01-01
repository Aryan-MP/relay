#!/usr/bin/env node
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";
import { modelConfig } from "./settings.js";
import { traceTo } from "./trace.js";

const HELP = `relay                  talk to the agent in this folder
relay run "<task>"     one task, without questions

  --auto               allow changes in the project and sandboxed commands
  --resume             go on with the last session of this folder
  --trace <file>       write one JSON line per event, without contents
  --json               with run: print the result as JSON

Set RELAY_MODEL and RELAY_API_KEY. RELAY_BASE_URL is for providers other than OpenAI.
Without --auto, "run" can only read.`;

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      auto: { type: "boolean", default: false },
      resume: { type: "boolean", default: false },
      json: { type: "boolean", default: false },
      trace: { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) {
    console.log(HELP);
    return 0;
  }
  const [command, task, ...rest] = positionals;
  if (command !== undefined && (command !== "run" || !task || rest.length)) throw new Error(`I don't understand that.\n\n${HELP}`);

  // Your own key file, in your own home folder. A .env in the project is the project's, so it isn't read.
  const keys = `${process.env.HOME}/.relay/env`;
  const fromEnv = process.env.RELAY_API_KEY || process.env.OPENAI_API_KEY;
  if (existsSync(keys)) process.loadEnvFile(keys);

  if (fromEnv && process.platform === "darwin") {
    console.error(`relay: your API key is in the environment. On macOS, any program can read that, also from inside the sandbox. Put it in ${keys} instead.`);
  }

  const options = {
    resume: values.resume,
    mode: values.auto ? ("auto" as const) : ("ask" as const),
    on: values.trace ? traceTo(values.trace) : undefined,
    model: modelConfig(),
  };
  if (task) return (await import("./run.js")).runOnce(task, options, values.json);
  if (!process.stdin.isTTY) throw new Error('This needs a terminal. For scripts there is relay run "<task>".');
  return (await import("./tui.js")).startTui(options);
}

main().then(
  (code) => process.exit(code),
  (err: Error) => {
    console.error(`relay: ${err.message}`);
    process.exit(1);
  },
);

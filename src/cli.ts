import "dotenv/config";
import readline from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { Engine } from "./engine.js";

const resumeRequested = process.argv.includes("--resume");
const engine = new Engine(resumeRequested);

const mcpToolNames = await engine.init();
console.log(`  [mcp] connected to toy-server, discovered: ${mcpToolNames.join(", ")}\n`);

if (engine.wasResumed) {
  console.log(`Resumed session ${engine.session.id} (${engine.history.length} item(s) of prior context).\n`);
}

const rl = readline.createInterface({ input: stdin, output: stdout });

console.log("Relay: multi-turn chat with tools. Type 'exit' to quit. (--resume to continue the last session)\n");

while (true) {
  const userText = await rl.question("you> ");
  if (userText.trim().toLowerCase() === "exit") break;

  let printedAssistantPrefix = false;

  const turn = engine.sendMessage(userText, rl.question.bind(rl), {
    onTextDelta(delta) {
      if (!printedAssistantPrefix) {
        process.stdout.write("assistant> ");
        printedAssistantPrefix = true;
      }
      process.stdout.write(delta);
    },
    onToolCallStart(name) {
      process.stdout.write(`  [tool call starting] ${name}...\n`);
    },
    onToolResult(name, result) {
      console.log(`  [tool result] ${result.slice(0, 300)}`);
    },
    onToolDenied(name) {
      console.log(`  [tool denied] ${name}`);
    },
    onUsage(input, output, total) {
      console.log(`  [usage] input=${input} output=${output} total=${total}`);
    },
    onCompaction(before, after) {
      console.log(`  [compaction] history went from ${before} to ${after} item(s)`);
    },
  });

  // A failed request ends the turn, not the session.
  await turn.catch((err: Error) => console.log(`  [error] ${err.message}`));

  if (printedAssistantPrefix) process.stdout.write("\n\n");
}

rl.close();
await engine.shutdown();

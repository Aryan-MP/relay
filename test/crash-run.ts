// Started by journal.test.ts as a process of its own, to be killed.
import { Engine } from "../src/engine.js";

const [root, home, baseURL] = process.argv.slice(2) as [string, string, string];
const engine = await Engine.start({
  root,
  home,
  ask: async () => "yes",
  model: { baseURL, apiKey: "test", model: "fake" },
  settings: { sandbox: { enabled: false, allowedDomains: [], allowRead: [], allowWrite: [] } },
});
await engine.send("charge the customer");

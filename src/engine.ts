import OpenAI from "openai";
import { join } from "node:path";
import { listToolSchemas, executeTool, isReadOnly, registerTool } from "./tools/registry.js";
import { loadMcpTools, type McpConnection } from "./tools/mcp.js";
import { checkPermission, allowTool, type Asker } from "./permissions.js";
import { compactHistory } from "./compaction.js";
import { loadSettings } from "./config.js";
import { createSession, findMostRecentSession, saveSession, type SessionFile } from "./session.js";

export interface EngineHooks {
  onTextDelta(delta: string): void;
  onToolCallStart(name: string, argsJson: string): void;
  onToolResult(name: string, result: string): void;
  onToolDenied(name: string): void;
  onUsage(input: number, output: number, total: number): void;
  onCompaction(beforeItems: number, afterItems: number): void;
}

// The streaming helper's finalResponse() decorates function_call items with
// a client-side `parsed_arguments` convenience field that the API itself
// does not accept as input — echoing it back verbatim causes a 400 on the
// next turn. Strip anything the API didn't put there before storing it.
function sanitizeForHistory(item: any) {
  if (item && typeof item === "object" && "parsed_arguments" in item) {
    const { parsed_arguments, ...rest } = item;
    return rest;
  }
  return item;
}

// Everything the loop needs to run a session, with no knowledge of how (or
// whether) any of it gets rendered — the plain CLI and the ink TUI both
// drive this same class through EngineHooks + an Asker.
export class Engine {
  private client: OpenAI;
  private model: string;
  private tools: ReturnType<typeof listToolSchemas> = [];
  private settings = loadSettings();
  private compactionThreshold: number;
  private mcpConnection: McpConnection | null = null;

  session: SessionFile;
  history: unknown[];
  wasResumed: boolean;
  lastInputTokens = 0;

  constructor(resume: boolean) {
    this.client = new OpenAI({
      baseURL: process.env.FOUNDRY_ENDPOINT,
      apiKey: process.env.FOUNDRY_API_KEY,
    });
    this.model = process.env.FOUNDRY_DEPLOYMENT!;
    this.compactionThreshold = this.settings.compactionThresholdTokens ?? 800;
    this.settings.alwaysAllowTools?.forEach(allowTool);

    const found = resume ? findMostRecentSession() : null;
    this.wasResumed = found !== null;
    this.session = found ?? createSession();
    this.history = this.session.history;

    if (this.history.length === 0) {
      // Working-directory-aware project instructions, injected once at the
      // start of a fresh session — the harness's minimal stand-in for
      // CLAUDE.md.
      this.history.push({
        role: "developer",
        content: `You are a coding assistant running in ${process.cwd()}.${
          this.settings.systemPrompt ? `\n\n${this.settings.systemPrompt}` : ""
        }`,
      });
    }
  }

  async init(): Promise<string[]> {
    const mcpServerPath = join(process.cwd(), "mcp-servers", "toy-server.ts");
    this.mcpConnection = await loadMcpTools(process.execPath, [mcpServerPath]);
    this.mcpConnection.tools.forEach(registerTool);
    this.tools = listToolSchemas();
    return this.mcpConnection.tools.map((t) => t.name);
  }

  async sendMessage(userText: string, ask: Asker, hooks: EngineHooks): Promise<void> {
    this.history.push({ role: "user", content: userText });

    while (true) {
      if (this.lastInputTokens > this.compactionThreshold) {
        const before = this.history.length;
        this.history = await compactHistory(this.client, this.model, this.history as any[]);
        hooks.onCompaction(before, this.history.length);
      }

      const stream = this.client.responses.stream({ model: this.model, input: this.history as any, tools: this.tools as any });

      for await (const event of stream) {
        if (event.type === "response.output_text.delta") {
          hooks.onTextDelta(event.delta);
        } else if (event.type === "response.output_item.added" && (event.item as any).type === "function_call") {
          hooks.onToolCallStart((event.item as any).name, "");
        }
      }

      const response = await stream.finalResponse();
      this.lastInputTokens = response.usage?.input_tokens ?? 0;
      hooks.onUsage(this.lastInputTokens, response.usage?.output_tokens ?? 0, response.usage?.total_tokens ?? 0);
      this.history.push(...response.output.map(sanitizeForHistory));

      const calls = response.output.filter((item: any) => item.type === "function_call") as any[];
      if (calls.length === 0) break;

      for (const call of calls) {
        const args = JSON.parse(call.arguments);
        const allowed = await checkPermission(ask, call.name, args, isReadOnly(call.name));
        if (!allowed) {
          hooks.onToolDenied(call.name);
          this.history.push({
            type: "function_call_output",
            call_id: call.call_id,
            output: "error: permission denied by user",
          });
          continue;
        }

        const result = await executeTool(call.name, args);
        hooks.onToolResult(call.name, result);
        this.history.push({ type: "function_call_output", call_id: call.call_id, output: result });
      }
    }

    this.session.history = this.history;
    saveSession(this.session);
  }

  async shutdown(): Promise<void> {
    await this.mcpConnection?.close();
  }
}

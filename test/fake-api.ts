// A local stand-in for the Responses API. It replays scripted answers, rejects
// what the real API rejects, and counts tokens with a simulated prompt cache.
// Tokens are characters divided by four, so the numbers compare, but they are not a bill.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

type Item = Record<string, any>;
export type Reply =
  | { items: Item[]; cutOff?: string }
  | { status: number; code?: string; message?: string }
  /** The connection closes after this much text. */
  | { breakAfter: string }
  /** Fails after the answer has started. */
  | { failed: string }
  /** Never answers. */
  | { hang: true };

const CACHE_MIN = 1_024;
const CACHE_STEP = 128;
export const tokens = (value: unknown) => Math.ceil(JSON.stringify(value).length / 4);

/** The rules about pairs. Breaking one is a 400 from the real API, and the end of the session. */
export function problemWith(input: Item[]): string | null {
  const calls = new Set<string>();
  const answered = new Set<string>();
  for (const [i, item] of input.entries()) {
    if (item.type === "function_call") calls.add(item.call_id);
    if (item.type === "function_call_output") {
      if (!calls.has(item.call_id)) return `No tool call found for function call output with call_id ${item.call_id}.`;
      answered.add(item.call_id);
    }
    if (item.type === "reasoning" && !["message", "function_call", "reasoning"].includes(input[i + 1]?.type)) {
      return `Item '${item.id}' of type 'reasoning' was provided without its required following item.`;
    }
    if (item.needs && input[i - 1]?.id !== item.needs) return `Item '${item.id}' was provided without its required 'reasoning' item: '${item.needs}'.`;
  }
  const open = [...calls].find((id) => !answered.has(id));
  return open ? `No tool output found for function call ${open}.` : null;
}

export class FakeApi {
  requests: Item[] = [];
  usage: { input: number; cached: number; output: number }[] = [];
  /** Some providers send no usage at all. */
  countTokens = true;
  private server: Server;
  private seen: string[][] = [];

  /** Gets each request, returns what the "model" says. */
  constructor(public reply: (request: Item, index: number) => Reply) {
    this.server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => this.answer(JSON.parse(body), res));
    });
  }

  async start(): Promise<string> {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  stop() {
    this.server.closeAllConnections();
    this.server.close();
  }

  private cached(request: Item): number {
    const parts = [request.tools ?? [], ...request.input].map((p) => JSON.stringify(p));
    let best = 0;
    for (const old of this.seen) {
      let size = 0;
      for (let i = 0; i < parts.length && parts[i] === old[i]; i++) size += parts[i]!.length / 4;
      best = Math.max(best, size);
    }
    this.seen.push(parts);
    return best < CACHE_MIN ? 0 : Math.floor(best / CACHE_STEP) * CACHE_STEP;
  }

  private answer(request: Item, res: import("node:http").ServerResponse) {
    this.requests.push(request);
    const problem = problemWith(request.input);
    const reply: Reply = problem ? { status: 400, message: problem } : this.reply(request, this.requests.length - 1);
    if ("hang" in reply) return;
    if ("status" in reply) {
      res.writeHead(reply.status, { "content-type": "application/json", "x-should-retry": "false" });
      return res.end(JSON.stringify({ error: { message: reply.message ?? "scripted failure", code: reply.code ?? null } }));
    }
    const items = "items" in reply ? reply.items : [];
    const input = tokens([request.tools ?? [], ...request.input]);
    const cached = Math.min(input, this.cached(request));
    const output = tokens(items);
    if ("items" in reply) this.usage.push({ input, cached, output });
    const cutOff = "items" in reply ? reply.cutOff : undefined;
    const response = {
      id: "resp", object: "response", model: "fake", output: items, status: cutOff ? "incomplete" : "completed",
      incomplete_details: cutOff ? { reason: cutOff } : null,
      output_text: textOf(items),
      usage: this.countTokens ? { input_tokens: input, input_tokens_details: { cached_tokens: cached }, output_tokens: output, total_tokens: input + output } : undefined,
    };
    if (!request.stream) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify(response));
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    let n = 0;
    const send = (event: Item) => res.write(`event: ${event.type}\ndata: ${JSON.stringify({ sequence_number: n++, ...event })}\n\n`);
    send({ type: "response.created", response: { ...response, status: "in_progress", output: [] } });
    if ("breakAfter" in reply) {
      send({ type: "response.output_text.delta", item_id: "m", output_index: 0, content_index: 0, delta: reply.breakAfter });
      setTimeout(() => res.destroy(), 20);
      return;
    }
    if ("failed" in reply) {
      send({ type: "response.failed", response: { ...response, status: "failed", error: { code: reply.failed, message: "scripted failure" } } });
      return void res.end();
    }
    items.forEach((item, output_index) => {
      send({ type: "response.output_item.added", output_index, item });
      if (item.type === "message") {
        const part = { type: "output_text", text: "", annotations: [] };
        send({ type: "response.content_part.added", item_id: item.id, output_index, content_index: 0, part });
        send({ type: "response.output_text.delta", item_id: item.id, output_index, content_index: 0, delta: item.content[0].text });
      }
      send({ type: "response.output_item.done", output_index, item });
    });
    send({ type: cutOff ? "response.incomplete" : "response.completed", response });
    res.end();
  }
}

const textOf = (items: Item[]) => items.filter((i) => i.type === "message").map((i) => i.content[0].text).join("");

let next = 0;
/** An assistant message, with the reasoning item that has to stay in front of it. */
export function say(text: string): Item[] {
  const id = ++next;
  return [
    { type: "reasoning", id: `rs_${id}`, summary: [] },
    { type: "message", id: `msg_${id}`, needs: `rs_${id}`, role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] },
  ];
}

/** One step with one or more tool calls. */
export function use(...calls: [name: string, args: unknown][]): Item[] {
  const id = ++next;
  return [
    { type: "reasoning", id: `rs_${id}`, summary: [] },
    ...calls.map(([name, args], i) => ({
      type: "function_call", id: `fc_${id}_${i}`, call_id: `call_${id}_${i}`, name, status: "completed",
      arguments: typeof args === "string" ? args : JSON.stringify(args),
      ...(i === 0 ? { needs: `rs_${id}` } : {}),
    })),
  ];
}

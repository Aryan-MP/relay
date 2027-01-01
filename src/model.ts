import OpenAI, { APIConnectionError, APIError, APIUserAbortError } from "openai";
import type { ModelConfig, Settings } from "./settings.js";
import type { Event, Item, Usage } from "./types.js";

export interface ModelAnswer {
  items: Item[];
  text: string;
  usage: Usage;
  /** Set when the model was cut off, for example by its output limit. */
  cutOff?: string;
}

interface ToolSchema {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  strict: boolean;
}

const MAX_BREAKS = 2;

/** The connection broke halfway through an answer. Nothing was kept, so the step can simply be done again. */
class StreamBroke extends Error {}

export class Model {
  private readonly client: OpenAI;

  constructor(
    private readonly config: ModelConfig,
    private readonly options: Pick<Settings, "reasoning" | "store"> & { cacheKey: string },
  ) {
    // The client retries by itself when a request can't start: no connection, 429 and 5xx, with growing waits.
    this.client = new OpenAI({ baseURL: config.baseURL, apiKey: config.apiKey, maxRetries: 4 });
  }

  async answer(input: Item[], tools: ToolSchema[], signal: AbortSignal, emit: (e: Event) => void, useTools = true): Promise<ModelAnswer> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.once(input, tools, signal, emit, useTools);
      } catch (err) {
        if (signal.aborted || !(err instanceof StreamBroke) || attempt > MAX_BREAKS) throw err;
        emit({ type: "retry", attempt, reason: err.message });
        await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
      }
    }
  }

  private async once(input: Item[], tools: ToolSchema[], signal: AbortSignal, emit: (e: Event) => void, useTools: boolean): Promise<ModelAnswer> {
    const { reasoning, store, cacheKey } = this.options;
    const stream = await this.client.responses.create(
      {
        model: this.config.model,
        input: input as OpenAI.Responses.ResponseInput,
        // Always the same list in the same order, also when no tool may be used: it is part of the cached start.
        tools: tools.map((tool) => ({ type: "function" as const, ...tool })),
        ...(useTools ? {} : { tool_choice: "none" as const }),
        stream: true,
        store,
        prompt_cache_key: cacheKey,
        ...(store ? {} : { include: ["reasoning.encrypted_content" as const] }),
        ...(reasoning ? { reasoning: { effort: reasoning } } : {}),
      },
      { signal },
    );

    const done: Item[] = [];
    let text = "";
    try {
      for await (const event of stream) {
        if (event.type === "response.output_text.delta") {
          text += event.delta;
          emit({ type: "text", delta: event.delta });
        } else if (event.type === "response.output_item.done") {
          done.push(event.item);
        } else if (event.type === "response.completed" || event.type === "response.incomplete") {
          const { output, usage, incomplete_details } = event.response;
          const answer: ModelAnswer = {
            items: output.length ? output : done,
            text,
            usage: {
              input: usage?.input_tokens ?? 0,
              cached: usage?.input_tokens_details?.cached_tokens ?? 0,
              output: usage?.output_tokens ?? 0,
            },
          };
          return event.type === "response.completed" ? answer : { ...answer, cutOff: incomplete_details?.reason ?? "unknown reason" };
        } else if (event.type === "response.failed") {
          throw new Error(`The model failed: ${event.response.error?.message ?? "no reason given"}`);
        } else if (event.type === "error") {
          throw new StreamBroke(event.message);
        }
      }
    } catch (err) {
      if (signal.aborted || err instanceof APIUserAbortError) throw err;
      // An error with a status is an answer from the API. One without is a broken connection.
      if (err instanceof APIConnectionError || (err instanceof Error && !(err instanceof APIError) && isNetworkError(err))) {
        throw new StreamBroke(err.message);
      }
      throw err;
    }
    if (signal.aborted) throw new APIUserAbortError();
    throw new StreamBroke("the answer stopped before it was complete");
  }
}

const isNetworkError = (err: Error) => err instanceof TypeError || "code" in err || "cause" in err;

export const isTooLong = (err: unknown): boolean =>
  err instanceof APIError && (err.code === "context_length_exceeded" || (err.status === 400 && /context (length|window)/i.test(err.message)));

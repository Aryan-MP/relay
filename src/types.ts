/** One entry of the conversation, exactly as the Responses API sends and accepts it. */
export type Item = Record<string, any>;

export interface Usage {
  input: number;
  cached: number;
  output: number;
}

/** Everything the loop tells the outside world. The screen, the trace and the tests all listen to this. */
export type Event =
  | { type: "text"; delta: string }
  | { type: "retry"; attempt: number; reason: string }
  | { type: "step"; step: number; usage: Usage; ms: number }
  | { type: "call"; id: string; name: string; args: unknown }
  | { type: "result"; id: string; name: string; output: string; ms: number; failed: boolean }
  | { type: "denied"; id: string; name: string; why: string }
  | { type: "cleared"; outputs: number; before: number; after: number }
  | { type: "summarized"; items: number; before: number; after: number; usage: Usage }
  | { type: "warning"; text: string };

export type Listener = (event: Event) => void;

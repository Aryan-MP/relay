import { Box, render, Static, Text, useApp, useInput } from "ink";
import TextInput from "ink-text-input";
import { useEffect, useRef, useState } from "react";
import { Engine, type EngineOptions } from "./engine.js";
import type { Answer, Question } from "./permissions.js";
import { callDetails, eventLine, printable } from "./show.js";
import type { Event, Usage } from "./types.js";

interface Line {
  id: number;
  kind: "you" | "relay" | "note" | "ask" | "error";
  text: string;
}

const COLORS = { you: "cyan", relay: "green", note: "gray", ask: "yellow", error: "red" } as const;

function LineView({ kind, text }: Omit<Line, "id">) {
  if (kind === "note" || kind === "ask" || kind === "error") return <Text color={COLORS[kind]}>  {text}</Text>;
  return (
    <Box marginTop={1}>
      <Text color={COLORS[kind]} bold>{kind}› </Text>
      <Text>{text}</Text>
    </Box>
  );
}

function App({ options }: { options: EngineOptions }) {
  const { exit } = useApp();
  const engine = useRef<Engine | null>(null);
  const turn = useRef<AbortController | null>(null);
  const nextId = useRef(0);
  const streamed = useRef("");

  const [header, setHeader] = useState("starting…");
  const [ready, setReady] = useState(false);
  const [lines, setLines] = useState<Line[]>([]);
  const [live, setLive] = useState("");
  const [input, setInput] = useState("");
  const [pending, setPending] = useState<{ question: Question; answer(a: Answer): void } | null>(null);
  const [total, setTotal] = useState<Usage>({ input: 0, cached: 0, output: 0 });

  const add = (kind: Line["kind"], text: string) => setLines((old) => [...old, { id: nextId.current++, kind, text }]);

  const showLive = (text: string) => setLive((streamed.current = text));

  function onEvent(event: Event) {
    options.on?.(event);
    if (event.type === "text") return showLive(streamed.current + event.delta);
    // What was streamed before a break, or before "this is too long", is streamed again.
    if (event.type === "retry" || event.type === "warning") showLive("");
    if (event.type === "step" || event.type === "summarized") {
      const { usage } = event;
      setTotal((old) => ({ input: old.input + usage.input, cached: old.cached + usage.cached, output: old.output + usage.output }));
    }
    if (event.type === "step") {
      const text = streamed.current.trim();
      if (text) add("relay", printable(text));
      showLive("");
    }
    const line = eventLine(event);
    if (line) add("note", line);
  }

  const ask = (question: Question, signal: AbortSignal) =>
    new Promise<Answer>((resolve) => {
      const answer = (a: Answer) => {
        signal.removeEventListener("abort", no);
        setPending(null);
        resolve(a);
      };
      const no = () => answer("no");
      signal.addEventListener("abort", no);
      // In the log above, where the terminal can scroll, so that nothing of it is ever cut off.
      add("ask", callDetails(question.tool, question.args));
      setPending({ question, answer });
    });

  useEffect(() => {
    Engine.start({ ...options, ask, on: onEvent }).then(
      (started) => {
        engine.current = started;
        const { id, resumed } = started.session;
        setHeader(`${options.model?.model}  ·  ${started.sandboxed ? "sandbox on" : "NO SANDBOX"}  ·  ${options.mode}`);
        add("note", resumed ? `session ${id}, resumed with ${started.history.length} items` : `session ${id}`);
        setReady(true);
      },
      (err: Error) => {
        add("error", err.message);
        setTimeout(exit, 50);
      },
    );
  }, []);

  useEffect(() => {
    // A closed terminal window must not leave a command running.
    const stop = () => void quit();
    for (const name of ["SIGTERM", "SIGHUP"] as const) process.once(name, stop);
  }, []);

  async function quit() {
    turn.current?.abort();
    await engine.current?.close();
    exit();
  }

  useInput((key, { ctrl, escape }) => {
    if (ctrl && key === "c") return void quit();
    if (escape && turn.current) return turn.current.abort();
    if (!pending) return;
    if (key === "y") pending.answer("yes");
    if (key === "n") pending.answer("no");
    if (key === "a" && pending.question.canAlways) pending.answer("always");
  });

  async function submit(value: string) {
    const text = value.trim();
    setInput("");
    if (!text || !engine.current || turn.current) return;
    if (text === "exit") return quit();
    add("you", text);
    turn.current = new AbortController();
    setReady(false);
    try {
      const result = await engine.current.send(text, turn.current.signal);
      if (result.status === "cancelled") add("note", "stopped");
      if (result.status === "cut-off") add("error", "the model was cut off");
      if (result.status === "step-limit") add("error", `stopped after ${result.steps} steps; say "go on" to continue`);
    } catch (err) {
      // A failed request ends the turn, not the session.
      add("error", printable((err as Error).message));
    }
    turn.current = null;
    showLive("");
    setReady(true);
  }

  return (
    <Box flexDirection="column">
      <Static items={lines}>{(line) => <LineView key={line.id} kind={line.kind} text={line.text} />}</Static>
      {live !== "" && <LineView kind="relay" text={printable(live)} />}
      {pending && (
        <Box borderStyle="round" borderColor="yellow" paddingX={1} marginTop={1} flexDirection="column">
          <Text color="yellow" bold>{pending.question.tool}: {pending.question.why}</Text>
          <Text>All of it is shown above. Allow it?</Text>
          <Text color="gray">y yes   n no{pending.question.canAlways ? "   a always in this session" : ""}</Text>
        </Box>
      )}
      {ready && (
        <Box marginTop={1}>
          <Text color="cyan" bold>you› </Text>
          <TextInput value={input} onChange={setInput} onSubmit={submit} />
        </Box>
      )}
      <Text color="gray">
        relay  ·  {header}
        {total.input > 0 && `  ·  ${total.input} tokens in, ${Math.round((100 * total.cached) / total.input)}% cached, ${total.output} out`}
        {!ready && !pending && turn.current && "  ·  working, esc stops it"}
      </Text>
    </Box>
  );
}

export async function startTui(options: EngineOptions): Promise<number> {
  await render(<App options={options} />, { exitOnCtrlC: false }).waitUntilExit();
  return 0;
}

import "dotenv/config";
import React, { useEffect, useRef, useState } from "react";
import { render, Box, Text, Static, useInput, useApp } from "ink";
import TextInput from "ink-text-input";
import { Engine } from "./engine.js";

interface LogLine {
  id: number;
  kind: "user" | "assistant" | "tool-call" | "tool-result" | "tool-denied" | "status" | "compaction" | "error";
  text: string;
}

interface PendingPermission {
  question: string;
  resolve: (answer: string) => void;
}

const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

function useSpinnerFrame(active: boolean): string {
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setFrame((f) => (f + 1) % SPINNER_FRAMES.length), 80);
    return () => clearInterval(timer);
  }, [active]);
  return SPINNER_FRAMES[frame]!;
}

function LogLineView({ line }: { line: LogLine }) {
  switch (line.kind) {
    case "user":
      return (
        <Text>
          <Text color="cyan" bold>
            you›{" "}
          </Text>
          {line.text}
        </Text>
      );
    case "assistant":
      return (
        <Text>
          <Text color="green" bold>
            assistant›{" "}
          </Text>
          {line.text}
        </Text>
      );
    case "tool-call":
      return <Text color="yellow">  ⚙ {line.text}</Text>;
    case "tool-result":
      return <Text color="gray">  ↳ {line.text}</Text>;
    case "tool-denied":
      return <Text color="red">  ✗ {line.text}</Text>;
    case "compaction":
      return <Text color="magenta">  ⟳ {line.text}</Text>;
    case "error":
      return <Text color="red">✗ {line.text}</Text>;
    case "status":
    default:
      return <Text color="gray" dimColor>{line.text}</Text>;
  }
}

function App() {
  const { exit } = useApp();
  const engineRef = useRef<Engine | null>(null);
  const nextId = useRef(0);

  const [ready, setReady] = useState(false);
  const [lines, setLines] = useState<LogLine[]>([]);
  const [liveText, setLiveText] = useState("");
  const [busy, setBusy] = useState(false);
  const [inputValue, setInputValue] = useState("");
  const [pending, setPending] = useState<PendingPermission | null>(null);
  const [usage, setUsage] = useState<{ input: number; output: number; total: number } | null>(null);

  const spinner = useSpinnerFrame(busy && liveText === "" && !pending);

  function pushLine(kind: LogLine["kind"], text: string) {
    setLines((prev) => [...prev, { id: nextId.current++, kind, text }]);
  }

  useEffect(() => {
    const engine = new Engine(process.argv.includes("--resume"));
    engineRef.current = engine;

    engine.init().then((mcpToolNames) => {
      pushLine("status", `[mcp] connected to toy-server, discovered: ${mcpToolNames.join(", ")}`);
      if (engine.wasResumed) {
        pushLine("status", `resumed session ${engine.session.id} (${engine.history.length} item(s) of prior context)`);
      } else {
        pushLine("status", `new session ${engine.session.id}`);
      }
      setReady(true);
    });

    return () => {
      engineRef.current?.shutdown();
    };
  }, []);

  useInput((input, key) => {
    if (key.ctrl && input === "c") {
      engineRef.current?.shutdown().finally(() => exit());
      return;
    }
    if (!pending) return;
    const answer = input.toLowerCase();
    if (answer === "y" || answer === "n" || answer === "a") {
      pending.resolve(answer);
      setPending(null);
    }
  });

  async function handleSubmit(value: string) {
    const text = value.trim();
    setInputValue("");
    if (!text) return;

    if (text.toLowerCase() === "exit") {
      await engineRef.current?.shutdown();
      exit();
      return;
    }

    const engine = engineRef.current;
    if (!engine || busy) return;

    pushLine("user", text);
    setBusy(true);
    let accumulated = "";

    const turn = engine.sendMessage(
      text,
      (question) => new Promise((resolve) => setPending({ question, resolve })),
      {
        onTextDelta(delta) {
          accumulated += delta;
          setLiveText(accumulated);
        },
        onToolCallStart(name) {
          pushLine("tool-call", `${name}(...)`);
        },
        onToolResult(name, result) {
          pushLine("tool-result", `${name} -> ${result.slice(0, 200)}`);
        },
        onToolDenied(name) {
          pushLine("tool-denied", `${name} denied by user`);
        },
        onUsage(input, output, total) {
          setUsage({ input, output, total });
        },
        onCompaction(before, after) {
          pushLine("compaction", `compacted history: ${before} -> ${after} item(s)`);
        },
      },
    );

    // A failed request ends the turn, not the session.
    await turn.catch((err: Error) => pushLine("error", err.message));

    if (accumulated) pushLine("assistant", accumulated);
    setLiveText("");
    setBusy(false);
  }

  return (
    <Box flexDirection="column">
      <Box borderStyle="round" borderColor="cyan" paddingX={1} marginBottom={1}>
        <Text color="cyan" bold>
          ⚡ RELAY
        </Text>
        <Text color="gray" dimColor>
          {"  "}coding agent harness · {process.env.FOUNDRY_DEPLOYMENT ?? "unknown model"}
        </Text>
      </Box>

      <Static items={lines}>{(line) => <LogLineView key={line.id} line={line} />}</Static>

      {liveText !== "" && (
        <Text>
          <Text color="green" bold>
            assistant›{" "}
          </Text>
          {liveText}
        </Text>
      )}

      {busy && liveText === "" && !pending && <Text color="gray">{spinner} thinking…</Text>}

      {pending && (
        <Box borderStyle="round" borderColor="yellow" paddingX={1} marginTop={1}>
          <Text color="yellow">{pending.question} </Text>
          <Text color="gray" dimColor>
            [y] allow [n] deny [a] always
          </Text>
        </Box>
      )}

      {!busy && !pending && ready && (
        <Box marginTop={1}>
          <Text color="cyan" bold>
            you›{" "}
          </Text>
          <TextInput value={inputValue} onChange={setInputValue} onSubmit={handleSubmit} />
        </Box>
      )}

      {!ready && <Text color="gray">connecting…</Text>}

      {usage && (
        <Text color="gray" dimColor>
          tokens · input: {usage.input} output: {usage.output} total: {usage.total}
        </Text>
      )}
    </Box>
  );
}

render(<App />, { exitOnCtrlC: false });

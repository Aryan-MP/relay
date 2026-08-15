<img src="assets/logo.svg" width="72" height="72" alt="Relay logo">

# Relay

A coding-agent harness built from scratch: the same architecture underneath tools like Claude Code, Codex, and Cursor's agent mode, built up one real, working phase at a time against a live model API instead of copied from a framework.

Relay is a learning project first. Every mechanic in here (streaming, tool calling, permissions, context compaction, session persistence, sandboxing, MCP extensibility) was built by first understanding the concept, wiring the smallest version that works, and verifying it against real API traffic, not assumed from documentation.

## What's actually in here

A harness is fundamentally a loop around a stateless model API: the model has no memory, so the harness owns all conversation state and resends it every turn. Everything below is a layer on top of that one idea.

- **Streaming**: responses render token-by-token via the Responses API's streaming events, not as one blocking wait.
- **Tool calling**: a `Tool` registry decouples the JSON schema a model sees from the code that actually runs, so tools can be added without touching the request/dispatch loop.
- **Built-in tools**: `read_file`, `write_file`, `edit_file`, `glob_files`, `grep_files`, and a sandboxed `run_shell_command` (timeout + output cap).
- **Permissions**: read-only tools run silently; anything that mutates state prompts for `[y]es / [n]o / [a]lways this session` before it's allowed to execute.
- **Context compaction**: once a turn's token usage crosses a threshold, older history gets summarized into a condensed note while recent turns stay verbatim.
- **Sessions**: every completed turn is checkpointed to disk (`.harness/sessions/`), so a session survives a process restart via `--resume`.
- **Config**: a `.harness/settings.json` loader, project-level overriding user-level, for compaction thresholds, pre-trusted tools, and project instructions.
- **Sandboxing**: file tools are jailed to the project root; the shell tool is killed on timeout and capped on output size.
- **MCP extensibility**: a real external MCP server (`mcp-servers/toy-server.ts`), running as its own OS process, gets discovered at runtime and folded into the same tool registry as the built-in tools.

## Architecture

The model/tool loop lives in `src/engine.ts` as a UI-agnostic `Engine` class. It knows nothing about how (or whether) anything gets rendered. It emits structured events (`onTextDelta`, `onToolCallStart`, `onUsage`, ...) and takes an injectable `Asker` for permission prompts instead of assuming a terminal exists. Two frontends drive it:

- `src/tui.tsx`: the Ink-based terminal UI (`npm run dev`), the primary way to use Relay.
- `src/cli.ts`: a plain-console REPL (`npm run dev:cli`), useful as a minimal fallback and for scripted testing.

```
src/
  engine.ts        the core loop: streaming, compaction, permission gating, session checkpointing
  tui.tsx          Ink terminal UI
  cli.ts           plain-console fallback
  permissions.ts   the ask/allow/deny gate
  compaction.ts    history summarization
  config.ts        user + project settings loader
  session.ts       session persistence (save/resume)
  tools/
    types.ts       the ToolDef contract
    registry.ts    name -> ToolDef, schema export, dispatch
    read.ts write.ts edit.ts glob.ts grep.ts   built-in file tools
    shell.ts       sandboxed shell tool (timeout, output cap)
    jail.ts        working-directory path jail
    mcp.ts         MCP client: discovers an external server's tools into the registry
mcp-servers/
  toy-server.ts    a standalone MCP server (its own process), exposing get_current_time
```

## Setup

Requires **Node 24+** (used for native `.ts` execution and `fs.globSync`) and an OpenAI-compatible Responses API endpoint. This was built against a GPT-5.5 deployment on Microsoft Foundry, but any Responses-API-compatible provider should work with the same client wiring.

```bash
npm install
cp .env.example .env   # fill in your endpoint, deployment name, and API key
npm run dev             # the Ink TUI
npm run dev:cli         # plain-console fallback
npm run typecheck       # tsc --noEmit
```

Type `exit` in either interface to quit, or `--resume` to continue the most recently saved session:

```bash
npm run dev -- --resume
```

## Known limitations (by design, for now)

This is a learning build, not a hardened product. Several gaps are named rather than fixed, because naming them was the point:

- The shell tool's sandbox is a `cwd` restriction and a timeout, not real isolation. Nothing stops a command from reading outside the project root via an absolute path or `cd`.
- Compaction is lossy: once older history is summarized, the original text is gone from the live session (though still recoverable from the saved session file on disk).
- MCP tool calls have no timeout of their own. A hung external server hangs the harness with it.
- The permission system has no per-path rules or hard denies; every mutating tool call gets the same `[y]/[n]/[a]` gate.

## License

MIT

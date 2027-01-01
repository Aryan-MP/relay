<picture>
  <source media="(prefers-reduced-motion: reduce) and (max-width: 600px)" srcset="assets/banner-phone-still.webp">
  <source media="(prefers-reduced-motion: reduce)" srcset="assets/banner-still.webp">
  <source media="(max-width: 600px)" srcset="assets/banner-phone.webp">
  <img src="assets/banner.webp" width="100%" alt="Relay: a coding agent written from scratch, and everything that broke. 8 bugs found by its own tests. A bright light moves around inside a glass box.">
</picture>

# Relay

A coding-agent harness I built from scratch, to understand how tools like Claude Code, Codex, and Cursor's agent mode actually work underneath, one small, real, working phase at a time.

This is a learning project, and it still shows. Every mechanic in here (streaming, tool calling, permissions, context compaction, session persistence, sandboxing, MCP extensibility) I built by first understanding the concept, wiring the smallest version that works, and verifying it against real API traffic instead of assuming it from documentation.

## What's actually in here

A harness is fundamentally a loop around a stateless model API: the model has no memory, so the harness owns all conversation state and resends it every turn. Everything below is a layer on top of that one idea.

- **Streaming**: responses render token-by-token via the Responses API's streaming events, not as one blocking wait.
- **Tool calling**: a `Tool` registry decouples the JSON schema a model sees from the code that actually runs, so tools can be added without touching the request/dispatch loop.
- **Built-in tools**: `read_file`, `write_file`, `edit_file`, `glob_files`, `grep_files`, and a sandboxed `run_shell_command` (timeout + output cap).
- **Permissions**: read-only tools run silently; anything that mutates state prompts for `[y]es / [n]o / [a]lways this session` before it's allowed to execute.
- **Context compaction**: once a turn's token usage crosses a threshold, older history gets summarized into a condensed note while recent turns stay verbatim.
- **Sessions**: every model response, with its tool results, is checkpointed to disk (`.harness/sessions/`), so a session survives a process restart via `--resume`.
- **Config**: a `.harness/settings.json` loader, project-level overriding user-level, for compaction thresholds, pre-trusted tools, and project instructions.
- **Sandboxing**: file tools are jailed to the project root, symlinks included; a shell command is killed with the programs it started when it runs too long or prints too much.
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
npm test                # no API key needed
```

Type `exit` in either interface to quit, or `--resume` to continue the most recently saved session:

```bash
npm run dev -- --resume
```

## How it fails

`npm test` drives the real engine against a scripted local copy of the API, so it needs no key. The tests came after the first version. Writing them turned up these bugs, now fixed:

| What went wrong | What happens now |
|---|---|
| `glob_files` and `grep_files` accepted absolute paths, so the model could read files outside the project without a permission prompt | Every match goes through the path jail |
| A symlink inside the project led every file tool outside it | The jail checks the real path, also for files that don't exist yet |
| A command that timed out was reported as killed while the programs it had started kept running | The whole process group is killed |
| Too much output was reported as a timeout, and stderr never reached the model | The real reason is reported, with the output so far |
| `edit_file` changed `$&` in new text into the old text | Text is written exactly as given |
| Compaction could separate a tool call from its result, which the API rejects, and it summarized the system instructions away | The cut moves back to a safe point, and the instructions stay word for word |
| One failed API request ended the program and lost the turn | The finished steps are on disk and the session goes on |
| A damaged session file made `--resume` crash | It is skipped, and saves are atomic |

## Known limitations (by design, for now)

This is a learning build, not a hardened product. Several gaps are named rather than fixed, because naming them was the point:

- The shell tool's sandbox is a `cwd` restriction and a timeout, not real isolation. Nothing stops a command from reading outside the project root via an absolute path or `cd`.
- Compaction is lossy: once older history is summarized, the model no longer sees the original text. The originals stay in the session file on disk, under `compacted`. The default threshold is only 800 tokens, so it starts early; set `compactionThresholdTokens` higher for real work.
- A hung MCP server blocks the turn for up to 60 seconds before the call fails.
- Read-only tools never ask, and that includes reading a `.env` file inside the project. What they read goes to the model provider.
- A project's own `.harness/settings.json` can pre-trust tools, the shell included. Read that file before running Relay in a repository you don't trust.
- The tests run on Linux and macOS. The Windows code path for killing a process tree is untested.
- The permission system has no per-path rules or hard denies; every mutating tool call gets the same `[y]/[n]/[a]` gate.

## License

MIT

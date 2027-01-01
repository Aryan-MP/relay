<picture>
  <source media="(prefers-reduced-motion: reduce) and (max-width: 600px)" srcset="assets/banner-phone-still.webp">
  <source media="(prefers-reduced-motion: reduce)" srcset="assets/banner-still.webp">
  <source media="(max-width: 600px)" srcset="assets/banner-phone.webp">
  <img src="assets/banner.webp" width="100%" alt="Relay: a coding agent written from scratch, and everything that broke. 8 bugs found by its own tests. A bright light moves around inside a glass box.">
</picture>

# Relay

A small coding agent for the terminal, written from scratch in TypeScript. It reads and changes files, runs commands, and talks to any model behind the OpenAI Responses API.

The loop around a model fits on one page. What happens when the context is full, the process dies halfway through a command, or a file tells the agent to do harm is the hard part. This repository is about that part. It is a learning project: use Claude Code or Codex for your real work, and read this to see what they have to solve.

## What it does about failure

| What goes wrong | What Relay does | Tested by |
|---|---|---|
| The conversation gets too long | Old tool outputs are cleared rarely and many at once, so the provider's prompt cache keeps working. If that isn't enough, the conversation is summarized, and the user's own words stay | every possible cut of a session, at five budgets, against the API's pairing rules |
| The process dies during a command | Each step is on disk before the next one starts. After `--resume` the model is told which command may or may not have run, and nothing is repeated by itself | `kill -9` in the middle of a command, and a session file cut at every byte |
| One tool returns millions of characters | The model gets at most 30,000 characters, start and end, and a file to look up the rest | a 20 MB file |
| A command wants more than the project | The operating system stops it: no network, no `.env`, no home folder, no writing outside the project | 16 attempts from inside the sandbox |
| A command never ends, or hides from the time limit | Its whole process tree is stopped, also programs that left the group | a program that calls `setsid` |
| The project itself is hostile | Its settings can lower two limits and nothing else. A `.env` in the project is not read | five attacks through settings |
| A question to the user hides half of the command | Control characters become visible, and a command is never shortened | an escape sequence that clears the line |
| The model never finishes | It stops after 50 steps, and "go on" continues | a model that calls the same tool forever |
| The connection breaks halfway through an answer | The half answer is thrown away and the step is done again, twice at most | a server that hangs up |

## What the context handling saves

Every request sends the whole conversation again. Providers charge much less for a request that starts like an earlier one, often about a tenth. An agent that tidies up its history on every step loses that discount on every step. Version 0.1 did.

Ten scripted sessions, run through the real engine, tools and API client. Only the model is replaced, by a script, and the cache is simulated:

| | Summaries | From the cache | Cost, in new tokens | Without the "huge log" session |
|---|---|---|---|---|
| 0.1 with its default of 800 tokens | 353 | 9% | 3,701,293 | 1,482,544 |
| 0.1 with the same budget as 1.0 | 11 | 62% | 3,532,438 | 1,314,676 |
| **1.0, budget 32,000** | **0** | **87%** | **936,115** | **922,836** |

- **The fair number is 30%.** That is 1.0 against 0.1 at the same budget, without the session that reads one huge log. That log alone makes up most of the larger difference, and the output limit solved it, not the context handling.
- **Sessions that never fill the budget got 2 to 11% more expensive**, because 1.0 sends longer instructions.
- This says what the harness costs. It doesn't say how well a model works with it. I haven't measured that.

All ten sessions are in [`results/context.md`](results/context.md).

## Quick start

You need Node 24, and macOS or Linux. On Linux also `bubblewrap`, `socat` and `ripgrep`. On Windows, use WSL.

```bash
git clone https://github.com/Aryan-MP/relay && cd relay
npm ci && npm run build && npm link
```

Put your key in `~/.relay/env`, not in a project:

```bash
mkdir -p ~/.relay && cp .env.example ~/.relay/env && chmod 600 ~/.relay/env
```

Then, in a project:

```bash
relay                                     # talk to it
relay --resume                            # go on with the last session
relay run "why does the build fail?"      # one task; can only read
relay run "fix the failing test" --auto   # may change files and run sandboxed commands
```

`--trace steps.jsonl` writes one line per step with times and token counts, without the contents. `--json` prints the result for a script. The exit code is 0 when it is done, 1 for an error, 2 at the step limit.

## How it works

```mermaid
flowchart TD
    U[You or a script] --> L[Loop]
    L --> C[Context: enough room?]
    C --> M[Model]
    M -->|answer| U
    M -->|tool call| P{May it run?}
    P -->|no| J
    P -->|yes| T[Tool, sandboxed if it is a command]
    T --> J[Journal on disk]
    J --> L
```

- **[`engine.ts`](src/engine.ts)** is the loop. It knows nothing about screens: it reports events and asks questions. The terminal interface, `relay run` and the tests use the same one.
- **[`context.ts`](src/context.ts)** follows the size of the conversation. At 60% of the budget it clears old outputs, if that frees at least 15%. At 85% it asks for a summary, as one more question at the end of the same conversation, so that request is cached too.
- **[`journal.ts`](src/journal.ts)** is a file that is only added to. A line "this is running" goes in before each tool, and its result after. A call without a result is what a crash looks like.
- **[`sandbox.ts`](src/sandbox.ts)** sets up [sandbox-runtime](https://github.com/anthropics/sandbox-runtime), which uses Seatbelt on macOS and bubblewrap on Linux. Each session gets an empty home folder of its own.
- **[`permissions.ts`](src/permissions.ts)** decides what asks. Reading is free. Changes and commands ask, or run by themselves with `--auto`. Secrets, MCP tools and commands without a sandbox ask a person, and in a script the answer is no.

## Settings

In `~/.relay/settings.json`, all optional:

```json
{
  "contextTokens": 128000,
  "maxSteps": 50,
  "reasoning": "medium",
  "sandbox": { "allowedDomains": ["registry.npmjs.org"], "allowRead": [], "allowWrite": [] },
  "passEnv": [],
  "allowTools": [],
  "mcpServers": { "clock": { "command": "node", "args": ["/path/to/server.js"] } }
}
```

A project can have its own `.relay/settings.json`, with `contextTokens` and `maxSteps` only, and only to lower them. Instructions for a project go in `AGENTS.md`.

## Known limits

- **Not tried with a real model since the rewrite.** 0.1 ran against a real one. 1.0 has only run against the local stand-in, which checks the pairing rules I know of.
- **The sandbox doesn't make the result safe.** Code that the agent writes runs with all your rights when you start it yourself. Read the changes first.
- **The sandbox can read more than the project:** system files, installed tools, and other folders outside your home folder.
- **MCP servers run outside the sandbox**, as you. Only add servers you trust.
- **After `kill -9`, a running command goes on by itself**, inside the sandbox. Ctrl-C and a normal stop do end it.
- **Reading a file sends it to the model provider.** Files that look like secrets ask first, by name. A key in `config.ts` is not recognised.
- **A summary loses detail.** The original stays in `.relay/sessions/`, as plain text that only your user can read.
- Token counts between two answers are an estimate, four characters per token. It is too low for Chinese or Japanese text.
- `npm audit` reports a memory problem in the version of zod inside sandbox-runtime. Relay only gives it your own settings to check.

## Development

```bash
npm test           # no key, no network
npm run typecheck
npm run bench      # the table above, for this version
```

To compare with the old version: `git worktree add ../relay-v0 v0.1.0`, `npm ci` in that folder, then `npm run bench -- --v0 ../relay-v0`.

Built together with Claude Code. I planned it, decided and checked; most of the code of 1.0 was written by the model.

## License

MIT

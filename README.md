<picture>
  <source media="(prefers-reduced-motion: reduce) and (max-width: 600px)" srcset="assets/banner-phone-still.webp">
  <source media="(prefers-reduced-motion: reduce)" srcset="assets/banner-still.webp">
  <source media="(max-width: 600px)" srcset="assets/banner-phone.webp">
  <img src="assets/banner.webp" width="100%" alt="Relay: a coding agent from scratch, built to survive crashes and bad commands. Survives kill -9 in the middle of a command. A bright light moves around inside a glass box.">
</picture>

# Relay

A small coding agent for the terminal, written from scratch in TypeScript. It reads and changes files, runs commands, and talks to any model behind the OpenAI Responses API.

The loop around a model fits on one page. What happens when the context is full, the process dies halfway through a command, or a file tells the agent to do harm is the hard part. This repository is about that part. It is a learning project: use Claude Code or Codex for your real work, and read this to see what they have to solve.

## What it does about failure

| What goes wrong | What Relay does | Tested by |
|---|---|---|
| The conversation gets too long | Old tool outputs are cleared rarely and many at once, so the provider's prompt cache keeps working. If that isn't enough, the conversation is summarized. The user's first message and newest ones stay next to the summary, long ones shortened | every possible cut of a session, at five budgets, against the API's pairing rules |
| The process dies during a command | Each step is on disk before the next one starts. After `--resume` the model is told which command may or may not have run, and nothing is repeated by itself | `kill -9` in the middle of a command, and a session file cut at every byte |
| One tool returns millions of characters | The model gets at most 30,000 characters, start and end, and a file to look up the rest | a 20 MB file |
| A command wants more than the project | The operating system stops it: no network, no `.env`, no home folder, no writing outside the project, and no changes to `.git` or to files that are known to run by themselves later, such as `.npmrc` and editor tasks | 31 attempts from inside the sandbox |
| A command never ends, or hides from the time limit | Its whole process tree is stopped, also programs that left the group | programs that leave their group, and then their parent |
| The project itself is hostile | Its settings can lower two limits and nothing else. It can't bring its own sessions, MCP programs or a `.env`, and its links don't lead out, also when they are swapped while a file is being opened | the attacks in [`attacks.test.ts`](test/attacks.test.ts) |
| A question to the user hides half of the command | Control characters become visible, and a command is never shortened | an escape sequence that clears the line |
| The model never finishes | It stops after 50 steps, and "go on" continues | a model that calls the same tool forever |
| The connection breaks halfway through an answer | The half answer is thrown away and the step is done again, twice at most | a server that hangs up |

## What the context handling saves

Every request sends the whole conversation again. Providers charge much less for a request that starts like an earlier one, often about a tenth. An agent that tidies up its history on every step loses that discount on every step. Version 0.1 did.

Ten scripted sessions, run through the real engine, tools and API client. Only the model is replaced, by a script, and the cache is simulated. Cost counts a cached token as 0.1, a new one as 1 and a written one as 5:

| Nine sessions | Summaries | Outputs cleared | From the cache | Cost, in new tokens |
|---|---|---|---|---|
| 0.1 with its default of 800 tokens | 350 | 0 | 19% | 2,257,609 |
| 0.1 with the same budget as 1.0 | 9 | 0 | 86% | 1,441,186 |
| **1.0, budget 32,000** | **0** | 182 | 87% | **1,039,102** |

- **That is 28% less at the same budget.** Forgetting has a price, so I ran it again with a model that keeps needing earlier files and reads them again when they are gone. The gain is then 25 to 27%.
- **The tenth session reads one huge log, and I left it out of the table.** With it, the difference looks like 71%. But that comes from the limit on tool outputs, not from the context handling.
- **Sessions that never fill the budget got 3 to 9% more expensive**, because 1.0 sends longer instructions.
- This says what the harness costs. It doesn't say how well a model works with it. I haven't measured that.

All ten sessions are in [`results/context.md`](results/context.md).

## Quick start

You need Node 24, and macOS or Linux. On Linux also `bubblewrap`, `socat` and `ripgrep`. On Windows, use WSL. Relay tests its sandbox when it starts. If the sandbox doesn't work, Relay says why and asks before every command; recent Ubuntu versions [block it by default](https://github.com/anthropics/sandbox-runtime#platform-specific-dependencies).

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

`--trace steps.jsonl` writes one line per step with times, sizes, token counts and tool names, and no other text. `--json` prints the result for a script. The exit code is 0 when it is done, 1 for an error, 2 at the step limit.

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
- **[`journal.ts`](src/journal.ts)** is a file that is only added to, in `~/.relay/projects/`. Only one Relay at a time can have it open; the lock is SQLite's, because the system releases it when a process dies. A line "this is running" goes in before each tool, and its result after. A call without a result is what a crash looks like.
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

A project can have its own `.relay/settings.json`, with `contextTokens` and `maxSteps` only, and only to lower them. Instructions for a project go in `AGENTS.md`. MCP servers start in your home folder, and find the project's path in `RELAY_PROJECT`.

## Known limits

- **Not tried with a real model since the rewrite.** 0.1 ran against a real one. 1.0 has only run against the local stand-in, which checks the pairing rules I know of.
- **The sandbox doesn't make the result safe.** Code that the agent writes runs with all your rights when you start it yourself. Read the changes first. That includes `package.json`: a command may change its scripts, because that is normal work.
- **The sandbox can read more than the project:** system files, installed tools, and other folders outside your home folder.
- **On macOS, a command can read the environment that other programs were started with**, Relay's included. No sandbox rule I tried prevents it. So keep the key in `~/.relay/env`; Relay warns you if it finds it in the environment.
- **On macOS, a program can outlive its command** if it sets out to hide. It stays in the sandbox.
- **Creating a file can leave empty folders outside the project**, if a program swaps a folder for a link at that moment. The file itself is not created.
- **On Linux, a command can create files such as `.vscode/tasks.json` in a subfolder**, or a new repository. What is there when Relay starts is protected, up to six folders deep. On macOS all of it is.
- **Commands can't commit**, because `.git` is read-only for them. That part is yours.
- **MCP servers run outside the sandbox**, as you. Only add servers you trust.
- **After `kill -9`, a running command goes on by itself**, inside the sandbox. Ctrl-C and a normal stop do end it.
- **Reading a file sends it to the model provider.** Files that look like secrets ask first, by name. A key in `config.ts` is not recognised.
- **A summary loses detail.** The original stays in `~/.relay/projects/`, as plain text that only your user can read.
- Token counts between two answers are an estimate, four characters per token. It is too low for Chinese or Japanese text.
- `npm audit` reports a memory problem in the version of zod inside sandbox-runtime. Relay only gives it your own settings to check.

## Development

```bash
npm test           # no key, no network
npm run typecheck
npm run bench      # the table above, for this version
```

To compare with the old version: `git worktree add ../relay-v0 v0.1.0`, `npm ci` in that folder, then `npm run bench -- --v0 ../relay-v0`. Add `--look-back 4` for the model that needs earlier files again.

A second model reviewed 1.0 three times, and tried to break it. The first round found 15 problems, among them two ways out of the sandbox. The second found 10 more, and showed that one of my fixes could be beaten by swapping folders fast enough. The third found six small ones and no way out. What could be fixed is fixed and mostly covered by tests. What could not is in the list above.

Built together with Claude Code. I planned it, decided and checked; most of the code of 1.0 was written by the model.

## License

MIT

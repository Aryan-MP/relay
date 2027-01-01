import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SandboxManager } from "@anthropic-ai/sandbox-runtime";
import { cleanEnv, realPath, toolFolders } from "./env.js";
import type { Settings } from "./settings.js";
import { PRIVATE_GLOBS, RUNS_ELSEWHERE } from "./tools/jail.js";

/** Turns a command into one that the operating system keeps inside the project. */
export interface Sandbox {
  wrap(command: string): Promise<string>;
  /** To call after each command. */
  done(): void;
  close(): Promise<void>;
}

// On Linux the sandbox starts a helper program of its own, which is often installed in the home folder.
const HELPERS = fileURLToPath(new URL("../vendor", import.meta.resolve("@anthropic-ai/sandbox-runtime")));

/** The same names in subfolders. macOS forbids them by pattern. Linux can only forbid what is there now. */
function deeperDown(root: string): string[] {
  const names = [".git", ...RUNS_ELSEWHERE];
  if (process.platform === "darwin") return names.flatMap((name) => [join(root, "**", name), join(root, "**", name, "**")]);
  const wanted = names.flatMap((name) => ["-o", "-name", name]).slice(1);
  const found = spawnSync("find", [root, "-mindepth", "2", "-maxdepth", "6", "-name", "node_modules", "-prune", "-o", "(", ...wanted, ")", "-print0", "-prune"], {
    encoding: "utf-8",
    maxBuffer: 16 * 1024 * 1024,
  });
  return found.stdout.split("\0").filter(Boolean);
}

const quote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

/**
 * Inside the sandbox a command can:
 * - write to the project and to its own temporary folder, but not to .git, .relay or anything that
 *   another program runs by itself later, such as editor tasks;
 * - read the system, the project (not .env and key files) and installed tools, but not the rest of the home folder;
 * - reach only the domains in your settings, so by default no network at all.
 */
export async function startSandbox(root: string, settings: Settings["sandbox"]): Promise<Sandbox | { unavailable: string }> {
  if (!settings.enabled) return { unavailable: "it is switched off in your settings" };
  if (process.platform === "win32") return { unavailable: "Relay has no sandbox on Windows; use WSL" };
  const { errors } = SandboxManager.checkDependencies();
  if (errors.length) return { unavailable: errors.join("; ") };

  const temp = realpathSync(mkdtempSync(join(tmpdir(), "relay-")));
  const home = join(temp, "home");
  mkdirSync(home);
  const clean = () => rmSync(temp, { recursive: true, force: true });
  process.once("exit", clean);

  const path = realPath();
  try {
    await SandboxManager.initialize({
      network: { allowedDomains: settings.allowedDomains, deniedDomains: [] },
      filesystem: {
        denyRead: [realpathSync(homedir())],
        allowRead: [root, temp, HELPERS, ...toolFolders(path), ...settings.allowRead],
        allowWrite: [root, temp, ...settings.allowWrite],
        denyWrite: [
          // All of .git: a hook, a config or one small pointer file is enough to run code at your next "git status".
          ...[".relay", ".git", ...RUNS_ELSEWHERE].map((path) => join(root, path)),
          ...deeperDown(root),
        ],
      },
      // Not in denyRead: allowing the project would open them again.
      credentials: { files: PRIVATE_GLOBS.map((glob) => ({ path: join(root, glob), mode: "deny" as const })) },
    });
  } catch (err) {
    clean();
    return { unavailable: (err as Error).message };
  }

  // Tools write caches and settings to the home folder. They get an empty one of their own.
  const setup = `export HOME=${quote(home)} TMPDIR=${quote(temp)} PATH=${quote(path.join(":"))}\n`;
  const sandbox: Sandbox = {
    wrap: (command) => SandboxManager.wrapWithSandbox(setup + command),
    done: () => SandboxManager.cleanupAfterCommand(),
    async close() {
      process.off("exit", clean);
      await SandboxManager.reset();
      clean();
    },
  };

  // Everything can be installed and still not work, for example when the system forbids user namespaces.
  const test = spawnSync(await sandbox.wrap("echo works"), { shell: true, cwd: root, env: cleanEnv(), encoding: "utf-8", timeout: 10_000 });
  sandbox.done();
  if (test.stdout?.trim() === "works") return sandbox;
  await sandbox.close();
  return { unavailable: `it doesn't work on this machine: ${(test.stderr || String(test.error ?? "no reason given")).trim().slice(0, 300)}` };
}

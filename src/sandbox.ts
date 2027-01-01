import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SandboxManager } from "@anthropic-ai/sandbox-runtime";
import { realPath, toolFolders } from "./env.js";
import type { Settings } from "./settings.js";
import { PRIVATE_GLOBS } from "./tools/jail.js";

/** Turns a command into one that the operating system keeps inside the project. */
export interface Sandbox {
  wrap(command: string): Promise<string>;
  /** To call after each command. */
  done(): void;
  close(): Promise<void>;
}

// On Linux the sandbox starts a helper program of its own, which is often installed in the home folder.
const HELPERS = fileURLToPath(new URL("../vendor", import.meta.resolve("@anthropic-ai/sandbox-runtime")));

const quote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

/**
 * Inside the sandbox a command can:
 * - write to the project (not to .relay, git's hooks and config, or editor settings) and to its own temporary folder;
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
        // The library protects git's hooks and config too, but only in the folder Relay was started from.
        denyWrite: [".relay", ".git/hooks", ".git/config"].map((path) => join(root, path)),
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
  return {
    wrap: (command) => SandboxManager.wrapWithSandbox(setup + command),
    done: () => SandboxManager.cleanupAfterCommand(),
    async close() {
      process.off("exit", clean);
      await SandboxManager.reset();
      clean();
    },
  };
}

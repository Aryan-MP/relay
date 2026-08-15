import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

export interface Settings {
  compactionThresholdTokens?: number;
  alwaysAllowTools?: string[];
  systemPrompt?: string;
}

function readJsonIfExists(path: string): Partial<Settings> {
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(readFileSync(path, "utf-8"));
  } catch (err: any) {
    console.log(`  [config] warning: failed to parse ${path}: ${err.message}`);
    return {};
  }
}

// User-level settings apply everywhere; project-level settings are scoped to
// whatever directory the harness is run from, and win on conflict — the same
// precedence Claude Code uses between ~/.claude and ./.claude.
export function loadSettings(): Settings {
  const userSettings = readJsonIfExists(join(homedir(), ".harness", "settings.json"));
  const projectSettings = readJsonIfExists(join(process.cwd(), ".harness", "settings.json"));
  return { ...userSettings, ...projectSettings };
}

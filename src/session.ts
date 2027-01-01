import { readFileSync, renameSync, writeFileSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const sessionsDir = () => join(process.cwd(), ".harness", "sessions");

export interface SessionFile {
  id: string;
  createdAt: string;
  updatedAt: string;
  history: unknown[];
  /** Original items that compaction replaced with a summary, oldest first. */
  compacted?: unknown[];
}

function ensureDir() {
  mkdirSync(sessionsDir(), { recursive: true });
}

export function createSession(): SessionFile {
  const now = new Date().toISOString();
  return { id: `session-${Date.now()}`, createdAt: now, updatedAt: now, history: [] };
}

export function findMostRecentSession(): SessionFile | null {
  ensureDir();
  const files = readdirSync(sessionsDir()).filter((f) => f.endsWith(".json"));
  const sorted = files
    .map((f) => ({ f, mtime: statSync(join(sessionsDir(), f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);

  // Skip a file that is damaged, so it can't block resuming an older one.
  for (const { f } of sorted) {
    try {
      const session = JSON.parse(readFileSync(join(sessionsDir(), f), "utf-8"));
      if (Array.isArray(session?.history)) return session;
    } catch {
      // Not valid JSON: try the next one.
    }
  }
  return null;
}

// Called after every model response and its tool results, not just on exit,
// so a crash loses at most the step in progress. Written to a temp file and
// renamed: a crash while saving leaves the previous version intact.
export function saveSession(session: SessionFile) {
  ensureDir();
  session.updatedAt = new Date().toISOString();
  const path = join(sessionsDir(), `${session.id}.json`);
  writeFileSync(`${path}.tmp`, JSON.stringify(session, null, 2), "utf-8");
  renameSync(`${path}.tmp`, path);
}

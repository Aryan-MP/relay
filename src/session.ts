import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const SESSIONS_DIR = join(process.cwd(), ".harness", "sessions");

export interface SessionFile {
  id: string;
  createdAt: string;
  updatedAt: string;
  history: unknown[];
}

function ensureDir() {
  mkdirSync(SESSIONS_DIR, { recursive: true });
}

export function createSession(): SessionFile {
  const now = new Date().toISOString();
  return { id: `session-${Date.now()}`, createdAt: now, updatedAt: now, history: [] };
}

export function findMostRecentSession(): SessionFile | null {
  ensureDir();
  const files = readdirSync(SESSIONS_DIR).filter((f) => f.endsWith(".json"));
  if (files.length === 0) return null;

  const sorted = files
    .map((f) => ({ f, mtime: statSync(join(SESSIONS_DIR, f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
  const newest = sorted[0]!.f;

  return JSON.parse(readFileSync(join(SESSIONS_DIR, newest), "utf-8"));
}

// Called after every completed turn, not just on exit — a crash mid-session
// still leaves the last finished turn recoverable on disk.
export function saveSession(session: SessionFile) {
  ensureDir();
  session.updatedAt = new Date().toISOString();
  writeFileSync(join(SESSIONS_DIR, `${session.id}.json`), JSON.stringify(session, null, 2), "utf-8");
}

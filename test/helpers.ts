import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Every test file runs in its own process, so changing directory here gives
// each file a private project root.
export function useTempProject(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "relay-test-")));
  process.chdir(dir);
  return dir;
}

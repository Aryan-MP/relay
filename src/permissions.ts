export type Asker = (question: string) => Promise<string>;

// Once the user says "always" for a tool, it's allowed for the rest of the
// process — this is intentionally in-memory only, not persisted to disk.
const allowedThisSession = new Set<string>();

// Lets project/user config pre-trust specific tools (e.g. write_file in a
// scratch repo) without requiring an interactive "always" the first time.
export function allowTool(name: string) {
  allowedThisSession.add(name);
}

export async function checkPermission(
  ask: Asker,
  toolName: string,
  args: unknown,
  readOnly: boolean,
): Promise<boolean> {
  if (readOnly) return true;
  if (allowedThisSession.has(toolName)) return true;

  const answer = (
    await ask(`  [permission] allow ${toolName}(${JSON.stringify(args)})? [y]es / [n]o / [a]lways this session: `)
  )
    .trim()
    .toLowerCase();

  if (answer === "a" || answer === "always") {
    allowedThisSession.add(toolName);
    return true;
  }
  return answer === "y" || answer === "yes";
}

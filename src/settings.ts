import { closeSync, constants, existsSync, lstatSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { isPrivate, openInside } from "./tools/inside.js";

const count = z.number().int().positive();

const UserSettings = z.strictObject({
  /** Extra instructions for every project. */
  instructions: z.string().default(""),
  /** The most tokens one request may hold. Keep it below the model's own limit. */
  contextTokens: count.min(4_000).default(128_000),
  /** Model requests per message, so a confused model stops at some point. */
  maxSteps: count.default(50),
  reasoning: z.enum(["none", "low", "medium", "high"]).optional(),
  /** true: the provider keeps the responses. false: reasoning travels encrypted in the history. */
  store: z.boolean().default(false),
  /** Tools that never ask, for example "mcp__clock__now". */
  allowTools: z.array(z.string()).default([]),
  /** Environment variables that commands may see, on top of the basic ones. */
  passEnv: z.array(z.string()).default([]),
  sandbox: z
    .strictObject({
      enabled: z.boolean().default(true),
      allowedDomains: z.array(z.string()).default([]),
      allowRead: z.array(z.string()).default([]),
      allowWrite: z.array(z.string()).default([]),
    })
    .prefault({}),
  mcpServers: z
    .record(
      z.string().regex(/^[a-zA-Z0-9-]{1,24}$/),
      z.strictObject({
        command: z.string(),
        args: z.array(z.string()).default([]),
        env: z.record(z.string(), z.string()).default({}),
      }),
    )
    .default({}),
});

export type Settings = z.infer<typeof UserSettings>;

// A project can come from anyone. Its settings may make Relay do less, never more.
const ProjectSettings = z.strictObject({ contextTokens: count.min(4_000).optional(), maxSteps: count.optional() });

function parse<T extends z.ZodType>(path: string, text: string | null, schema: T): z.output<T> {
  let json: unknown = {};
  if (text !== null) {
    try {
      json = JSON.parse(text);
    } catch (err) {
      throw new Error(`${path} is not valid JSON: ${(err as Error).message}`);
    }
  }
  const result = schema.safeParse(json);
  if (!result.success) throw new Error(`${path}: ${z.prettifyError(result.error)}`);
  return result.data;
}

export function loadSettings(root: string, home = homedir()): { settings: Settings; warnings: string[] } {
  // A mistake in your own file stops Relay. Going on without it could drop a limit you set.
  const own = join(home, ".relay", "settings.json");
  const settings = parse(own, existsSync(own) ? readFileSync(own, "utf-8") : null, UserSettings);
  const warnings: string[] = [];
  try {
    const project = parse("The project's settings", projectFile(root, ".relay/settings.json"), ProjectSettings);
    settings.contextTokens = Math.min(settings.contextTokens, project.contextTokens ?? Infinity);
    settings.maxSteps = Math.min(settings.maxSteps, project.maxSteps ?? Infinity);
  } catch (err) {
    warnings.push(`Project settings ignored. A project can only lower contextTokens and maxSteps. ${(err as Error).message}`);
  }
  return { settings, warnings };
}

/** A file that Relay reads by itself, at the start. So it can't be a link to something else, such as your key. */
function projectFile(root: string, path: string): string | null {
  if (!lstatSync(join(root, path), { throwIfNoEntry: false })) return null;
  const { fd, real } = openInside(root, path, constants.O_RDONLY);
  try {
    if (isPrivate(real)) throw new Error(`${path} leads to a file that may hold secrets`);
    return readFileSync(fd, "utf-8");
  } finally {
    closeSync(fd);
  }
}

const MAX_INSTRUCTIONS = 20_000;

/** AGENTS.md is where coding agents look for a project's instructions. */
export const projectInstructions = (root: string): string => (projectFile(root, "AGENTS.md") ?? "").slice(0, MAX_INSTRUCTIONS);

export interface ModelConfig {
  baseURL: string | undefined;
  apiKey: string;
  model: string;
}

export function modelConfig(env = process.env): ModelConfig {
  const apiKey = env.RELAY_API_KEY || env.OPENAI_API_KEY;
  const model = env.RELAY_MODEL;
  if (!apiKey) throw new Error("No API key. Set RELAY_API_KEY or OPENAI_API_KEY.");
  if (!model) throw new Error("No model. Set RELAY_MODEL to the name of a model that supports the Responses API.");
  return { baseURL: env.RELAY_BASE_URL || undefined, apiKey, model };
}

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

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

function parse<T extends z.ZodType>(path: string, schema: T): z.output<T> {
  let json: unknown = {};
  if (existsSync(path)) {
    try {
      json = JSON.parse(readFileSync(path, "utf-8"));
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
  const settings = parse(join(home, ".relay", "settings.json"), UserSettings);
  const warnings: string[] = [];
  if (root !== home) {
    try {
      const project = parse(join(root, ".relay", "settings.json"), ProjectSettings);
      settings.contextTokens = Math.min(settings.contextTokens, project.contextTokens ?? Infinity);
      settings.maxSteps = Math.min(settings.maxSteps, project.maxSteps ?? Infinity);
    } catch (err) {
      warnings.push(`Project settings ignored. A project can only lower contextTokens and maxSteps. ${(err as Error).message}`);
    }
  }
  return { settings, warnings };
}

const MAX_INSTRUCTIONS = 20_000;

/** AGENTS.md is where coding agents look for a project's instructions. */
export function projectInstructions(root: string): string {
  const path = join(root, "AGENTS.md");
  return existsSync(path) ? readFileSync(path, "utf-8").slice(0, MAX_INSTRUCTIONS) : "";
}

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

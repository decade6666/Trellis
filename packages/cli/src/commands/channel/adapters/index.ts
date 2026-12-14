/**
 * Worker adapter factory.
 *
 * Each provider implements a `WorkerAdapter` describing how to:
 *
 *   - launch the worker CLI (`buildArgs`)
 *   - create a per-worker mutable context (`createCtx`)
 *   - report readiness for user input (`isReady`)
 *   - parse a line of stdout into channel events (`parseLine`)
 *   - encode a channel user message for stdin (`encodeUserMessage`)
 *
 * `getAdapter(name)` returns the right adapter. supervisor.ts and spawn.ts
 * stay provider-agnostic — adding a new provider means writing a new
 * `<name>.ts` adapter and registering it here.
 */

import {
  buildClaudeArgs,
  encodeClaudeInterruptMessage,
  encodeClaudeUserMessage,
  parseClaudeLine,
} from "./claude.js";
import type { ParseResult } from "./types.js";

// `Provider` is derived from REGISTRY at the bottom of this file, so
// adding a new adapter to REGISTRY automatically widens the type and
// the CLI accepts the new value without further edits.

/** Per-worker adapter state. Each adapter owns its shape. */
export type AdapterCtx = unknown;

export interface SupervisorView {
  /** Args passed to `buildArgs`. Adapters read what they need (model, resume, systemPrompt). */
  resume?: string;
  model?: string;
  systemPrompt: string;
  /**
   * Path to a file containing the system prompt (written by the supervisor).
   * When set, adapters that support file-based prompt flags (claude:
   * `--append-system-prompt-file`) SHOULD use it instead of inlining the
   * prompt on the command line — long command lines exceed OS limits
   * (Windows CreateProcess: 32,767 chars → spawn ENAMETOOLONG).
   */
  systemPromptFile?: string;
  cwd: string;
}

export interface WorkerAdapter<Ctx = AdapterCtx> {
  /** Display + binary name. */
  readonly provider: Provider;
  /** Build the CLI args used to spawn the worker process. */
  buildArgs(view: SupervisorView): string[];
  /** Fresh per-worker context. */
  createCtx(): Ctx;
  /** Returns true when the adapter can accept a user message via stdin. */
  isReady(ctx: Ctx): boolean;
  /** Parse one line of worker stdout into channel events + side effects. */
  parseLine(line: string, ctx: Ctx): ParseResult;
  /**
   * Encode a channel-side user message into the bytes that should be
   * written to the worker's stdin (may include multiple lines).
   */
  encodeUserMessage(text: string, ctx: Ctx): string;
  /**
   * Encode an interrupt redirect. Adapters may add provider-specific
   * control frames before the replacement user message.
   */
  encodeInterruptMessage(text: string, ctx: Ctx): string;
}

/** Claude adapter — stream-json over stdio. */
const claudeAdapter: WorkerAdapter<undefined> = {
  provider: "claude",
  buildArgs(view) {
    return buildClaudeArgs({
      resumeSessionId: view.resume,
      model: view.model,
      systemPrompt: view.systemPrompt,
      systemPromptFile: view.systemPromptFile,
    });
  },
  createCtx() {
    return undefined;
  },
  isReady() {
    return true;
  },
  parseLine(line) {
    return parseClaudeLine(line);
  },
  encodeUserMessage(text) {
    return encodeClaudeUserMessage(text);
  },
  encodeInterruptMessage(text) {
    return encodeClaudeInterruptMessage(text);
  },
};

/**
 * Single source of truth for known providers. Adding a new adapter:
 *   1. write `adapters/<name>.ts`
 *   2. add `<name>: <name>Adapter` here
 * No other file in the runtime needs to change.
 */
const REGISTRY = {
  claude: claudeAdapter,
} as const;

export type Provider = keyof typeof REGISTRY;

/** Runtime list of registered providers — used by CLI validation. */
export function listProviders(): Provider[] {
  return Object.keys(REGISTRY) as Provider[];
}

export function isProvider(value: string): value is Provider {
  return value in REGISTRY;
}

export function getAdapter(provider: Provider): WorkerAdapter<AdapterCtx> {
  const a = REGISTRY[provider];
  if (!a) {
    throw new Error(
      `Unknown provider '${provider}' (registered: ${listProviders().join(", ")})`,
    );
  }
  return a as WorkerAdapter<AdapterCtx>;
}

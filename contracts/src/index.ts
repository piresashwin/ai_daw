// Shared contracts for every part of the DAW.
// The command catalog lives in commands.json (one source of truth); this file
// adds the envelope/event types and helpers built from it.

import catalog from './commands.json' with { type: 'json' };
import { validate, type JsonSchema } from './validate.js';

export { validate, type JsonSchema };

export interface CommandSpec {
  name: string;
  description: string;
  /** true when the command changes the song (goes into an undo group) */
  mutating: boolean;
  params: JsonSchema;
}

export const COMMANDS: CommandSpec[] = catalog.commands as unknown as CommandSpec[];
export const COMMAND_MAP: ReadonlyMap<string, CommandSpec> = new Map(COMMANDS.map((c) => [c.name, c]));

export type Origin = 'user' | 'ai';

/** UI or agent -> brain -> engine */
export interface CommandEnvelope {
  id: string;
  type?: 'command';
  name: string;
  params: Record<string, unknown>;
  origin: Origin;
  undoGroup?: string;
}

export interface Reply {
  id: string;
  type: 'result';
  ok: boolean;
  result?: unknown;
  error?: string;
}

/** engine -> brain -> UI */
export interface EngineEvent {
  rev: number;
  type: 'StateChanged' | 'TransportChanged' | 'Meters' | 'Error';
  path: string;
  value: unknown;
}

/** Messages the brain's WebSocket accepts from clients. */
export type ClientMessage =
  | ({ type: 'command' } & Omit<CommandEnvelope, 'type'>)
  | { type: 'hello'; token: string }
  | { type: 'chat'; id: string; text: string }
  | { type: 'chatReset' };

/** Messages the brain sends to clients. */
export type ServerMessage =
  | Reply
  | { type: 'event'; event: EngineEvent }
  | { type: 'welcome'; engine: string; rev: number }
  | { type: 'chat'; id: string; role: 'assistant'; text: string; done: boolean; undoGroup?: string }
  | { type: 'agentStep'; id: string; tool: string; args: Record<string, unknown>; ok: boolean; error?: string }
  | { type: 'error'; error: string };

/** Check a command name and its params against the catalog. Returns error strings (empty = valid). */
export function checkCommand(name: string, params: unknown): string[] {
  const spec = COMMAND_MAP.get(name);
  if (!spec) return [`Unknown command "${name}"`];
  return validate(spec.params, params ?? {}, 'params');
}

export function isMutating(name: string): boolean {
  return COMMAND_MAP.get(name)?.mutating ?? false;
}

/** The catalog in OpenAI tool format, for the agent (P3) and the eval (P0). */
export function toOpenAITools() {
  return COMMANDS.map((c) => ({
    type: 'function' as const,
    // some providers (e.g. Runware) reject an empty `properties`; send a dummy optional one (the brain strips it)
    function: { name: c.name, description: c.description, parameters: Object.keys((c.params as any)?.properties ?? {}).length ? c.params : { ...(c.params as any), type: 'object', properties: { _unused: { type: 'string', description: 'ignored; leave out' } } } },
  }));
}

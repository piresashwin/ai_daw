// The one interface the brain uses to talk to an audio engine.
// MockEngine (in-memory) and HttpEngine (the P1 C++ audio host) both implement it,
// so the router, agent and UI never know which one is running.

import type { EngineEvent } from '@daw/contracts';

export interface Engine {
  /** short name shown to clients, e.g. "mock" or "http" */
  readonly kind: string;
  /** connect / start; resolves when the engine is ready for commands */
  start(): Promise<void>;
  /** run one catalog command; resolves with its result or rejects with an Error */
  call(name: string, params: Record<string, unknown>, undoGroup?: string): Promise<unknown>;
  /** subscribe to change events; returns an unsubscribe function */
  onEvent(listener: (e: EngineEvent) => void): () => void;
  /** last event revision seen */
  readonly rev: number;
  stop(): Promise<void>;
}

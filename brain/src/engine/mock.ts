// In-memory engine built on the P0 mock DAW (eval/daw.mjs).
// Lets the brain, agent and UI run with no C++ audio host.

import type { EngineEvent } from '@daw/contracts';
import { isMutating } from '@daw/contracts';
// eval/daw.mjs is plain JS; typed loosely here
import { MockDaw, FIXTURES } from '@daw/eval/daw';
import type { Engine } from './types.js';

type Listener = (e: EngineEvent) => void;

export class MockEngine implements Engine {
  readonly kind = 'mock';
  rev = 0;
  private daw: { call(name: string, args: unknown): unknown; summary(): unknown };
  private listeners = new Set<Listener>();

  constructor(fixture: keyof typeof FIXTURES | null = null) {
    this.daw = new MockDaw(fixture ? FIXTURES[fixture] : {});
  }

  async start(): Promise<void> {
    this.emit({ type: 'StateChanged', path: 'session', value: this.daw.summary() });
  }

  async call(name: string, params: Record<string, unknown>): Promise<unknown> {
    const result = this.daw.call(name, params); // throws Error on bad input
    if (isMutating(name)) this.emit({ type: 'StateChanged', path: 'session', value: this.daw.summary() });
    if (name === 'transport') this.emit({ type: 'TransportChanged', path: 'transport', value: params.action });
    return result;
  }

  onEvent(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async stop(): Promise<void> {
    this.listeners.clear();
  }

  // The mock sends the whole session summary on every change. The real audio host
  // sends fine-grained paths (tracks/t3, clips/c7) from Tracktion's ValueTree.
  private emit(e: Omit<EngineEvent, 'rev'>) {
    this.rev += 1;
    const ev: EngineEvent = { rev: this.rev, ...e };
    for (const l of this.listeners) l(ev);
  }
}

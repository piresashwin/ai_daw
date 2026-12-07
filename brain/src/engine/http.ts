// Engine adapter for the P1 C++ audio host.
// Protocol (prototype; gRPC later, same message shapes):
//   POST {url}/command   body: { id, name, params, undoGroup }  -> { id, ok, result | error }
//   GET  {url}/events    Server-Sent Events, one JSON EngineEvent per "data:" line
// Every request carries "Authorization: Bearer <token>".

import type { EngineEvent } from '@daw/contracts';
import type { Engine } from './types.js';

type Listener = (e: EngineEvent) => void;

export class HttpEngine implements Engine {
  readonly kind = 'http';
  rev = 0;
  private listeners = new Set<Listener>();
  private abort = new AbortController();
  private seq = 0;

  constructor(private url: string, private token: string) {}

  private headers() {
    return { 'Content-Type': 'application/json', Authorization: `Bearer ${this.token}` };
  }

  async start(): Promise<void> {
    // fail fast with a clear message if the audio host isn't running
    const res = await fetch(`${this.url}/health`, { headers: this.headers() }).catch(() => null);
    if (!res?.ok) throw new Error(`Audio host not reachable at ${this.url}. Start audio-host first, or use ENGINE=mock.`);
    void this.listen();
  }

  async call(name: string, params: Record<string, unknown>, undoGroup?: string): Promise<unknown> {
    this.seq += 1;
    const res = await fetch(`${this.url}/command`, {
      method: 'POST', headers: this.headers(),
      body: JSON.stringify({ id: `b-${this.seq}`, name, params, undoGroup }),
      signal: AbortSignal.timeout(5000),
    });
    const body = (await res.json()) as { ok: boolean; result?: unknown; error?: string };
    if (!body.ok) throw new Error(body.error ?? `Command ${name} failed`);
    return body.result;
  }

  onEvent(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async stop(): Promise<void> {
    this.abort.abort();
    this.listeners.clear();
  }

  // Read the SSE stream and fan events out to listeners; reconnect with ?since=rev.
  private async listen(): Promise<void> {
    while (!this.abort.signal.aborted) {
      try {
        const res = await fetch(`${this.url}/events?since=${this.rev}`, { headers: this.headers(), signal: this.abort.signal });
        if (!res.body) throw new Error('no event stream');
        const decoder = new TextDecoder();
        let buf = '';
        for await (const chunk of res.body) {
          buf += decoder.decode(chunk as Uint8Array, { stream: true });
          let i: number;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const block = buf.slice(0, i); buf = buf.slice(i + 2);
            const data = block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('');
            if (!data) continue;
            const ev = JSON.parse(data) as EngineEvent;
            this.rev = Math.max(this.rev, ev.rev);
            for (const l of this.listeners) l(ev);
          }
        }
      } catch {
        if (this.abort.signal.aborted) return;
        await new Promise((r) => setTimeout(r, 1000)); // audio host restarting: retry
      }
    }
  }
}

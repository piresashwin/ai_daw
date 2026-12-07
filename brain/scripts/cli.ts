// Small client for trying the brain without a UI (P2 demo).
//
//   npm run cli                      runs the demo script (tempo, track, instrument, clip, notes, play)
//   npm run cli -- setTempo '{"bpm":120}'   sends one command
//
// Shows each reply and the events the brain broadcasts.

import WebSocket from 'ws';

const port = Number(process.env.BRAIN_PORT ?? 7800);
const token = process.env.BRAIN_TOKEN ?? 'dev';
const [name, paramsJson] = process.argv.slice(2);

// 4-bar D minor bassline, beats relative to the clip
const bassline = [38, 38, 34, 34, 41, 41, 36, 40].map((pitch, i) => ({ pitch, start: i * 2, length: 1.5, velocity: 100 }));

type Step = { name: string; params: Record<string, unknown> | ((r: Record<string, string>) => Record<string, unknown>) };
const demo: Step[] = [
  { name: 'setTempo', params: { bpm: 90 } },
  { name: 'setKey', params: { root: 'D', scale: 'minor' } },
  { name: 'addTrack', params: { kind: 'midi', name: 'Bass' } },
  { name: 'loadInstrument', params: (r) => ({ trackId: r.trackId!, pluginId: '4osc', preset: 'Sub Bass' }) },
  { name: 'addMidiClip', params: (r) => ({ trackId: r.trackId!, startBeat: 0, lengthBeats: 16, name: 'Bassline' }) },
  { name: 'writeNotes', params: (r) => ({ clipId: r.clipId!, notes: bassline, replace: true }) },
  { name: 'transport', params: { action: 'play' } },
  { name: 'getSession', params: {} },
];
const steps: Step[] = name ? [{ name, params: JSON.parse(paramsJson ?? '{}') }] : demo;

const ws = new WebSocket(`ws://127.0.0.1:${port}`);
const pending = new Map<string, (m: any) => void>();
let seq = 0;

ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', token })));
ws.on('message', async (raw) => {
  const msg = JSON.parse(String(raw));
  if (msg.type === 'welcome') {
    console.log(`connected: engine=${msg.engine}`);
    const ids: Record<string, string> = {};
    for (const step of steps) {
      const params = typeof step.params === 'function' ? step.params(ids) : step.params;
      const reply = await send(step.name, params);
      const shown = step.name === 'getSession' ? JSON.stringify(reply.result, null, 2) : JSON.stringify(reply.result ?? reply.error);
      console.log(`${reply.ok ? 'ok ' : 'ERR'} ${step.name.padEnd(15)} ${shown}`);
      if (reply.ok && reply.result && typeof reply.result === 'object') Object.assign(ids, reply.result);
    }
    ws.close();
  } else if (msg.type === 'result') {
    pending.get(msg.id)?.(msg); pending.delete(msg.id);
  } else if (msg.type === 'event') {
    console.log(`    event rev ${msg.event.rev} ${msg.event.type} ${msg.event.path}`);
  }
});
ws.on('close', (code, reason) => { if (code !== 1000 && code !== 1005) console.log(`closed: ${code} ${reason}`); });
ws.on('error', (e) => { console.error(`Cannot reach the brain on port ${port}: ${e.message}. Start it with "npm run brain".`); process.exit(1); });

function send(name: string, params: Record<string, unknown>): Promise<any> {
  seq += 1;
  const id = `cli-${seq}`;
  ws.send(JSON.stringify({ type: 'command', id, name, params, origin: 'user' }));
  return new Promise((resolve) => pending.set(id, resolve));
}

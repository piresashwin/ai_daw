// Talk to the AI agent from a terminal (P3 demo, no UI needed).
//
//   npm run chat -- "Make a 4-bar lo-fi beat at 80 bpm with drums, bass and keys"
//   npm run chat                     (interactive: type messages, "undo" to undo the last answer, "exit" to quit)

import WebSocket from 'ws';
import { createInterface } from 'node:readline/promises';

const port = Number(process.env.BRAIN_PORT ?? 7800);
const token = process.env.BRAIN_TOKEN ?? 'dev';
const oneShot = process.argv.slice(2).join(' ').trim();

const ws = new WebSocket(`ws://127.0.0.1:${port}`);
let seq = 0;
let waiting: ((m: any) => void) | null = null;

function send(msg: object) { ws.send(JSON.stringify(msg)); }

function ask(text: string): Promise<any> {
  return new Promise((resolve) => { waiting = resolve; send({ type: 'chat', id: `c${++seq}`, text }); });
}

function command(name: string, params: object = {}): Promise<any> {
  return new Promise((resolve) => { waiting = resolve; send({ type: 'command', id: `k${++seq}`, name, params, origin: 'user' }); });
}

ws.on('message', (raw) => {
  const msg = JSON.parse(String(raw));
  if (msg.type === 'agentStep') {
    const args = JSON.stringify(msg.args);
    console.log(`  ${msg.ok ? '✓' : '✗'} ${msg.tool} ${args.length > 90 ? args.slice(0, 90) + '…' : args}${msg.ok ? '' : `  -> ${msg.error}`}`);
  } else if ((msg.type === 'chat' && msg.done) || msg.type === 'result') {
    const w = waiting; waiting = null; w?.(msg);
  } else if (msg.type === 'welcome') {
    void main(msg.engine);
  }
});
ws.on('open', () => send({ type: 'hello', token }));
ws.on('error', () => { console.error(`Cannot reach the brain on ws://127.0.0.1:${port}. Start it with: npm run brain`); process.exit(1); });

async function main(engine: string) {
  console.log(`connected (engine=${engine})\n`);
  if (oneShot) {
    const r = await ask(oneShot);
    console.log(`\nAI: ${r.text}`);
    ws.close();
    return;
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  for (;;) {
    const text = (await rl.question('you> ')).trim();
    if (!text) continue;
    if (text === 'exit') break;
    if (text === 'undo') { const r = await command('undo'); console.log(r.ok ? `undone ${r.result?.undone ?? 'nothing'}` : r.error); continue; }
    if (text === 'play' || text === 'stop') { await command('transport', { action: text }); continue; }
    if (text === 'render') { const r = await command('render', { stems: false, format: 'wav' }); console.log(r.ok ? r.result.files.join('\n') : r.error); continue; }
    const r = await ask(text);
    console.log(`\nAI: ${r.text}\n`);
  }
  rl.close();
  ws.close();
}

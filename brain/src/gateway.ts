// WebSocket gateway: the only door into the brain for the UI (and the CLI).
// Protocol: JSON messages from @daw/contracts (ClientMessage / ServerMessage).
// The first message must be { type: "hello", token } or the socket is closed.

import { WebSocketServer, type WebSocket } from 'ws';
import type { ClientMessage, ServerMessage } from '@daw/contracts';
import type { Engine } from './engine/types.js';
import type { CommandRouter } from './commandRouter.js';
import type { Agent } from './agent.js';

export function startGateway(opts: { port: number; token: string; engine: Engine; router: CommandRouter; agent: Agent }) {
  const { port, token, engine, router, agent } = opts;
  const wss = new WebSocketServer({ host: '127.0.0.1', port });
  const clients = new Set<WebSocket>();

  const send = (ws: WebSocket, msg: ServerMessage) => ws.send(JSON.stringify(msg));

  engine.onEvent((e) => {
    for (const ws of clients) send(ws, { type: 'event', event: e });
  });

  wss.on('connection', (ws) => {
    let authed = false;
    const timer = setTimeout(() => { if (!authed) ws.close(4001, 'hello timeout'); }, 3000);

    ws.on('message', async (raw) => {
      let msg: ClientMessage;
      try { msg = JSON.parse(String(raw)) as ClientMessage; } catch { return send(ws, { type: 'error', error: 'Message is not valid JSON' }); }

      if (!authed) {
        if (msg.type === 'hello' && msg.token === token) {
          authed = true; clearTimeout(timer); clients.add(ws);
          return send(ws, { type: 'welcome', engine: engine.kind, rev: engine.rev });
        }
        return ws.close(4003, 'bad token');
      }

      if (msg.type === 'command') {
        try {
          const result = await router.run({ ...msg, params: msg.params ?? {}, origin: msg.origin ?? 'user' });
          send(ws, { type: 'result', id: msg.id, ok: true, result });
        } catch (e) {
          send(ws, { type: 'result', id: msg.id, ok: false, error: (e as Error).message });
        }
        return;
      }

      if (msg.type === 'chat') {
        try {
          const { answer, undoGroup } = await agent.run(msg.text, (s) => send(ws, { type: 'agentStep', id: msg.id, ...s }));
          send(ws, { type: 'chat', id: msg.id, role: 'assistant', text: answer, done: true, undoGroup });
        } catch (e) {
          send(ws, { type: 'chat', id: msg.id, role: 'assistant', text: `Sorry, that failed: ${(e as Error).message}`, done: true });
        }
        return;
      }

      if (msg.type === 'chatReset') {
        agent.reset();
        return;
      }

      send(ws, { type: 'error', error: `Unknown message type` });
    });

    ws.on('close', () => { clearTimeout(timer); clients.delete(ws); });
  });

  return wss;
}

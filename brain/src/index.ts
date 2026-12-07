// Brain entry point: pick an engine, start the router and the WebSocket gateway.
// Prints "READY <port>" on stdout when it can take connections (Tauri waits for this in P4).

import { config } from './config.js';
import { MockEngine } from './engine/mock.js';
import { HttpEngine } from './engine/http.js';
import type { Engine } from './engine/types.js';
import { CommandRouter } from './commandRouter.js';
import { startGateway } from './gateway.js';
import { Agent } from './agent.js';

async function main() {
  const engine: Engine = config.engine === 'http'
    ? new HttpEngine(config.audioHostUrl, config.audioHostToken)
    : new MockEngine();

  await engine.start();
  const router = new CommandRouter(engine);
  const agent = new Agent(config.llm, router);
  const llmProblem = await agent.check();
  console.log(llmProblem ? `brain: AI not ready: ${llmProblem}. Commands still work.` : `brain: AI ready: ${config.llm.model} @ ${config.llm.baseUrl}`);
  const wss = startGateway({ port: config.port, token: config.token, engine, router, agent });

  wss.on('listening', () => {
    console.log(`brain: engine=${engine.kind} ws://127.0.0.1:${config.port}`);
    console.log(`READY ${config.port}`);
  });

  const shutdown = async () => { wss.close(); await engine.stop(); process.exit(0); };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((e) => {
  console.error(`brain: ${e.message}`);
  process.exit(1);
});

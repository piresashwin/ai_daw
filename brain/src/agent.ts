// The AI agent (P3): turns a chat message into DAW commands using an
// OpenAI-compatible model server (LM Studio locally; Qwen through a provider later).
//
// One chat message = one undo group, so a single Undo removes everything the AI did.
// Every tool call goes through the CommandRouter, so it is validated exactly like a user click.

import { toOpenAITools } from '@daw/contracts';
import { SYSTEM_PROMPT } from '@daw/eval/prompt';
import type { CommandRouter } from './commandRouter.js';

export interface LlmConfig { baseUrl: string; model: string; apiKey: string }

export interface AgentStep { tool: string; args: Record<string, unknown>; ok: boolean; error?: string }

type Message =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };
interface ToolCall { id: string; type: 'function'; function: { name: string; arguments: string } }

const TOOLS = toOpenAITools();
const MAX_STEPS = 20;
const KEEP_TURNS = 6;        // earlier turns are kept as plain text only (no tool traffic) to save context

export class Agent {
  private turns: { user: string; assistant: string }[] = [];
  private busy = false;

  constructor(private llm: LlmConfig, private router: CommandRouter) {}

  reset() { this.turns = []; }

  /** Checks the model server is up and the model is loaded. Returns a problem description, or null. */
  async check(): Promise<string | null> {
    try {
      const r = await fetch(`${this.llm.baseUrl}/models`, { headers: this.headers(), signal: AbortSignal.timeout(3000) });
      if (!r.ok) return `model server answered HTTP ${r.status}`;
      const body = (await r.json()) as { data?: { id: string }[] };
      const ids = body.data?.map((m) => m.id) ?? [];
      if (ids.length && !ids.includes(this.llm.model)) return `model "${this.llm.model}" is not loaded (loaded: ${ids.join(', ')})`;
      return null;
    } catch {
      return `cannot reach ${this.llm.baseUrl} (is the LM Studio server running?)`;
    }
  }

  /** Runs one user message to completion. onStep is called after every tool call. */
  async run(text: string, onStep: (s: AgentStep) => void): Promise<{ answer: string; undoGroup: string; steps: AgentStep[] }> {
    if (this.busy) throw new Error('The AI is still working on the previous message.');
    this.busy = true;
    const undoGroup = this.router.beginGroup(`AI: ${text.slice(0, 40)}`, 'ai');
    const steps: AgentStep[] = [];

    const messages: Message[] = [{ role: 'system', content: SYSTEM_PROMPT }];
    for (const t of this.turns.slice(-KEEP_TURNS)) {
      messages.push({ role: 'user', content: t.user }, { role: 'assistant', content: t.assistant });
    }
    messages.push({ role: 'user', content: text });

    try {
      let answer = '';
      for (let i = 0; i < MAX_STEPS; i += 1) {
        const msg = await this.complete(messages);
        const calls = msg.tool_calls ?? [];
        messages.push({ role: 'assistant', content: msg.content ?? '', ...(calls.length ? { tool_calls: calls } : {}) });
        if (!calls.length) { answer = stripThinking(msg.content ?? ''); break; }

        for (const call of calls) {
          const tool = call.function?.name ?? '';
          let args: Record<string, unknown> = {};
          let result: unknown;
          let step: AgentStep;
          try {
            args = JSON.parse(call.function?.arguments || '{}');
            delete args._unused;
            result = await this.router.run({ id: call.id, name: tool, params: args, origin: 'ai', undoGroup });
            step = { tool, args, ok: true };
          } catch (e) {
            const error = (e as Error).message;
            result = { error };
            step = { tool, args, ok: false, error };
          }
          steps.push(step);
          onStep(step);
          messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result ?? null) });
        }
      }
      if (!answer) answer = `I stopped after ${MAX_STEPS} steps. What I did so far can be undone in one step.`;
      this.turns.push({ user: text, assistant: answer });
      return { answer, undoGroup, steps };
    } finally {
      this.busy = false;
    }
  }

  private headers() {
    return { 'Content-Type': 'application/json', Authorization: `Bearer ${this.llm.apiKey}` };
  }

  private async complete(messages: Message[]): Promise<{ content?: string | null; tool_calls?: ToolCall[] }> {
    const res = await fetch(`${this.llm.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ model: this.llm.model, messages, tools: TOOLS, tool_choice: 'auto', ...(process.env.LLM_TEMPERATURE ? { temperature: Number(process.env.LLM_TEMPERATURE) } : {}), max_tokens: 4096, stream: false }),
      signal: AbortSignal.timeout(300_000),
    });
    if (!res.ok) throw new Error(`Model server error ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const body = (await res.json()) as { choices?: { message?: { content?: string | null; tool_calls?: ToolCall[] } }[] };
    return body.choices?.[0]?.message ?? {};
  }
}

// Some local models print their reasoning in <think> tags; the user only needs the answer.
function stripThinking(s: string): string {
  return s.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
}

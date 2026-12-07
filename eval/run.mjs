#!/usr/bin/env node
// Milestone 0 evaluation: runs the composer scenarios and short commands against
// any OpenAI-compatible model server (LM Studio by default) and scores the results.
//
//   node run.mjs --model google/gemma-4-e2b
//   node run.mjs --model qwen/qwen3-4b --only C1,C4,S
//
// No npm packages needed (Node 18+).

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TOOLS, SCHEMAS } from './catalog.mjs';
import { validate } from './validate.mjs';
import { MockDaw, FIXTURES } from './daw.mjs';
import { ALL } from './scenarios.mjs';
import { SYSTEM_PROMPT } from './prompt.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

// ---------- options ----------
const argv = process.argv.slice(2);
const opt = (name, def) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : def; };
const BASE = (opt('base', process.env.LLM_BASE_URL || 'http://localhost:1234/v1')).replace(/\/$/, '');
const MODEL = opt('model', process.env.LLM_MODEL || 'google/gemma-4-e2b');
const API_KEY = opt('key', process.env.LLM_API_KEY || 'lm-studio');
const MAX_STEPS = Number(opt('max-steps', 15));
const TEMPERATURE = Number(opt('temperature', 0.2));
const TIMEOUT_MS = Number(opt('timeout', 300)) * 1000;
const ONLY = opt('only', '');

const selected = ALL.filter((c) => !ONLY || ONLY.split(',').some((x) => x.trim() && (c.id === x.trim() || (x.trim().length === 1 && c.id.startsWith(x.trim())))));

// ---------- model call ----------
async function chat(messages) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${BASE}/chat/completions`, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${API_KEY}` },
      body: JSON.stringify({ model: MODEL, messages, tools: TOOLS, tool_choice: 'auto', temperature: TEMPERATURE, max_tokens: 4096, stream: false }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return await res.json();
  } finally { clearTimeout(timer); }
}

// ---------- one test case ----------
async function runCase(tc) {
  const daw = new MockDaw(FIXTURES[tc.fixture]);
  const init = structuredClone(daw.s);
  const messages = [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: tc.prompt }];
  const calls = []; const invalid = [];
  let answer = ''; let steps = 0; let tokens = 0; let error = null;
  const t0 = Date.now();

  try {
    while (steps < MAX_STEPS) {
      steps += 1;
      const r = await chat(messages);
      tokens += r.usage?.total_tokens ?? 0;
      const msg = r.choices?.[0]?.message ?? {};
      const toolCalls = msg.tool_calls ?? [];
      messages.push({ role: 'assistant', content: msg.content ?? '', ...(toolCalls.length ? { tool_calls: toolCalls } : {}) });
      if (!toolCalls.length) { answer = msg.content ?? ''; break; }

      for (const tcall of toolCalls) {
        const name = tcall.function?.name;
        let args; let result;
        try { args = JSON.parse(tcall.function?.arguments || '{}'); } catch { args = null; }
        if (!SCHEMAS[name]) {
          invalid.push({ name, error: 'unknown tool' });
          result = { error: `Unknown tool "${name}".` };
        } else if (args === null) {
          invalid.push({ name, error: 'arguments are not valid JSON' });
          result = { error: 'Arguments were not valid JSON.' };
        } else {
          const errs = validate(SCHEMAS[name], args);
          if (errs.length) {
            invalid.push({ name, error: errs.slice(0, 3).join('; ') });
            result = { error: `Invalid arguments: ${errs.slice(0, 5).join('; ')}` };
          } else {
            try { result = daw.call(name, args); calls.push({ name, args, ok: true, result }); } catch (e) { calls.push({ name, args, ok: false, error: e.message }); result = { error: e.message }; }
          }
        }
        messages.push({ role: 'tool', tool_call_id: tcall.id, content: JSON.stringify(result) });
      }
    }
    if (steps >= MAX_STEPS && !answer) error = `stopped after ${MAX_STEPS} steps`;
  } catch (e) { error = e.name === 'AbortError' ? 'request timed out' : e.message; }

  const ms = Date.now() - t0;
  let verdict = { pass: false, why: error || 'no result' };
  if (!error || calls.length) {
    try { verdict = tc.check({ init, fin: daw.s, calls, answer }); } catch (e) { verdict = { pass: false, why: `check crashed: ${e.message}` }; }
  }
  const total = calls.length + invalid.length;
  return {
    id: tc.id, group: tc.group, prompt: tc.prompt, pass: verdict.pass, why: verdict.why, error,
    steps, ms, tokens, toolCalls: total, validCalls: calls.length, invalidCalls: invalid,
    failedCalls: calls.filter((c) => !c.ok).map((c) => ({ name: c.name, error: c.error })),
    calls: calls.map((c) => ({ name: c.name, args: c.args, ok: c.ok })), answer,
  };
}

// ---------- main ----------
async function main() {
  console.log(`Model ${MODEL} @ ${BASE} — ${selected.length} cases\n`);
  try { const r = await fetch(`${BASE}/models`, { headers: { Authorization: `Bearer ${API_KEY}` } }); if (!r.ok) throw new Error(`HTTP ${r.status}`); }
  catch (e) { console.error(`Cannot reach ${BASE} (${e.message}). Is the LM Studio server running?`); process.exit(1); }

  const results = [];
  for (const tc of selected) {
    process.stdout.write(`${tc.id.padEnd(4)} ${tc.prompt.slice(0, 60).padEnd(60)} `);
    const r = await runCase(tc);
    results.push(r);
    console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${(r.ms / 1000).toFixed(1)}s  calls ${r.validCalls}/${r.toolCalls}  ${r.pass ? '' : '- ' + r.why}`);
  }

  const sum = (f) => results.reduce((a, r) => a + f(r), 0);
  const totalCalls = sum((r) => r.toolCalls);
  const validRate = totalCalls ? sum((r) => r.validCalls) / totalCalls : 0;
  const groups = [...new Set(results.map((r) => r.group))].map((g) => {
    const rs = results.filter((r) => r.group === g);
    return { group: g, passed: rs.filter((r) => r.pass).length, total: rs.length };
  });
  const summary = {
    model: MODEL, base: BASE, date: new Date().toISOString(), cases: results.length,
    passed: results.filter((r) => r.pass).length,
    validToolCallRate: Number(validRate.toFixed(3)),
    avgSecondsPerCase: Number((sum((r) => r.ms) / results.length / 1000).toFixed(1)),
    totalTokens: sum((r) => r.tokens), groups,
  };

  const dir = join(HERE, 'results'); mkdirSync(dir, { recursive: true });
  const stamp = summary.date.replace(/[:.]/g, '-').slice(0, 19);
  const base = `${MODEL.replace(/[^a-z0-9.-]+/gi, '_')}_${stamp}`;
  writeFileSync(join(dir, `${base}.json`), JSON.stringify({ summary, results }, null, 2));

  const md = [
    `# Eval: ${MODEL}`, '', `Run ${summary.date} against ${BASE}`, '',
    `- Passed: **${summary.passed}/${summary.cases}**`,
    `- Valid tool calls: **${Math.round(validRate * 100)}%** (Milestone 0 bar: 90%)`,
    `- Average time per case: ${summary.avgSecondsPerCase} s`,
    `- Total tokens: ${summary.totalTokens}`, '',
    '| Group | Passed |', '| --- | --- |', ...groups.map((g) => `| ${g.group} | ${g.passed}/${g.total} |`), '',
    '| # | Result | Time | Valid calls | Why |', '| --- | --- | --- | --- | --- |',
    ...results.map((r) => `| ${r.id} | ${r.pass ? 'PASS' : 'FAIL'} | ${(r.ms / 1000).toFixed(1)} s | ${r.validCalls}/${r.toolCalls} | ${String(r.why).replace(/\|/g, '/')} |`),
  ].join('\n');
  writeFileSync(join(dir, `${base}.md`), md);

  console.log(`\nPassed ${summary.passed}/${summary.cases} · valid tool calls ${Math.round(validRate * 100)}% · avg ${summary.avgSecondsPerCase}s/case`);
  console.log(`Report: results/${base}.md`);
}

main();

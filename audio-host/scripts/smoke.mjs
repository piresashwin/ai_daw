// Smoke test for a running audio host: builds a 2-bar groove, renders it, checks the WAV has sound.
//   node audio-host/scripts/smoke.mjs [url] [token]
const url = process.argv[2] ?? 'http://127.0.0.1:7801';
const token = process.argv[3] ?? process.env.AUDIO_HOST_TOKEN ?? 'dev';
const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
let seq = 0;
let failures = 0;

async function cmd(name, params = {}, undoGroup) {
  const res = await fetch(`${url}/command`, { method: 'POST', headers, body: JSON.stringify({ id: ++seq, name, params, undoGroup }) });
  const body = await res.json();
  if (!body.ok) throw new Error(`${name}: ${body.error}`);
  return body.result;
}
function check(label, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  (${detail})` : ''}`);
  if (!ok) failures += 1;
}

const health = await fetch(`${url}/health`, { headers }).then((r) => r.json()).catch(() => null);
check('health', health?.ok === true);
if (!health?.ok) { console.log(`Audio host not reachable at ${url}`); process.exit(1); }

const g1 = `smoke-${Date.now()}`;
await cmd('setTempo', { bpm: 92 }, g1);
await cmd('setKey', { root: 'D', scale: 'minor' }, g1);
const { trackId: drums } = await cmd('addTrack', { kind: 'midi', name: 'Drums' }, g1);
await cmd('loadInstrument', { trackId: drums, pluginId: 'drumkit-basic' }, g1);
const { clipId: dclip } = await cmd('addMidiClip', { trackId: drums, startBeat: 0, lengthBeats: 8 }, g1);
const groove = [];
for (let b = 0; b < 8; b += 1) {
  groove.push({ pitch: 42, start: b, length: 0.25, velocity: 80 }, { pitch: 42, start: b + 0.5, length: 0.25, velocity: 60 });
  if (b % 2 === 0) groove.push({ pitch: 36, start: b, length: 0.25, velocity: 115 });
  else groove.push({ pitch: 38, start: b, length: 0.25, velocity: 105 });
}
const w = await cmd('writeNotes', { clipId: dclip, notes: groove, replace: true }, g1);
check('drum notes written', w.count === groove.length, `${w.count} notes`);

const { trackId: bass } = await cmd('addTrack', { kind: 'midi', name: 'Bass' }, g1);
await cmd('loadInstrument', { trackId: bass, pluginId: '4osc', preset: 'Sub Bass' }, g1);
const { clipId: bclip } = await cmd('addMidiClip', { trackId: bass, startBeat: 0, lengthBeats: 8 }, g1);
await cmd('writeNotes', { clipId: bclip, notes: [38, 38, 41, 43].map((p, i) => ({ pitch: p, start: i * 2, length: 1.5, velocity: 100 })), replace: true }, g1);
const { instanceId: verb } = await cmd('addEffect', { trackId: bass, pluginId: 'reverb', preset: 'Room' }, g1);
await cmd('setPluginParam', { instanceId: verb, param: 'mix', value: 0.3 }, g1);

const s = await cmd('getSession');
check('session has 2 tracks', s.tracks.length >= 2, `${s.tracks.length} tracks, ${s.bpm} bpm, ${s.key}`);

// bad input comes back as a clear error the agent can fix
try { await cmd('writeNotes', { clipId: bclip, notes: [{ pitch: 40, start: 9, length: 1, velocity: 90 }], replace: false }); check('rejects note outside clip', false); }
catch (e) { check('rejects note outside clip', /outside the clip/.test(e.message)); }

const r = await cmd('render', { stems: false, format: 'wav' });
check('render mix', r.files?.length === 1, r.files?.[0]);
const fs = await import('node:fs');
if (r.files?.[0] && fs.existsSync(r.files[0])) {
  const buf = fs.readFileSync(r.files[0]);
  const dataAt = buf.indexOf('data') + 8;
  let peak = 0;
  for (let i = dataAt; i + 1 < buf.length; i += 2) peak = Math.max(peak, Math.abs(buf.readInt16LE(i)));
  check('render has sound', peak > 1000, `peak ${(peak / 32768).toFixed(2)}`);
}
const m = await cmd('exportMidi', { perTrack: false });
check('export midi', m.files?.length === 1, m.files?.[0]);

const before = (await cmd('getSession')).tracks.length;
const u = await cmd('undo');
const after = (await cmd('getSession')).tracks.length;
check('undo removes the whole group', u.undone === g1 && after === before - 2, `${before} -> ${after} tracks`);

console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);

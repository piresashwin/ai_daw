// Test cases: the 20 composer scenarios from the spec + 30 short command requests.
// Each check gets ctx = { init, fin, calls, answer } and returns { pass, why }.
//   init / fin : session state before / after (see daw.mjs)
//   calls      : every valid, executed tool call [{ name, args, ok, result }]
//   answer     : the model's final text reply

import { MUTATING } from './catalog.mjs';

// ---------- helpers ----------
const NOTE_PC = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };
const D_MINOR = new Set([2, 4, 5, 7, 9, 10, 0]); // natural minor
const D_MINOR_EXT = new Set([...D_MINOR, 1, 11]); // + harmonic/melodic C#, B
const ok = (pass, why) => ({ pass: !!pass, why });
const called = (ctx, name) => ctx.calls.filter((c) => c.name === name && c.ok);
const mutated = (ctx) => ctx.calls.some((c) => c.ok && MUTATING.has(c.name));
const track = (st, id) => st.tracks.find((t) => t.id === id);
const trackByName = (st, re) => st.tracks.find((t) => re.test(t.name));
const clip = (st, id) => st.clips.find((c) => c.id === id);
const newClips = (ctx) => ctx.fin.clips.filter((c) => !ctx.init.clips.some((i) => i.id === c.id));
const changedClips = (ctx) => ctx.fin.clips.filter((c) => { const i = clip(ctx.init, c.id); return i && JSON.stringify(i.notes) !== JSON.stringify(c.notes); });
const abs = (c) => c.notes.map((n) => ({ ...n, at: c.startBeat + n.start }));
const allNotes = (st, filter = () => true) => st.clips.filter(filter).flatMap(abs);
const pcs = (notes) => notes.map((n) => ((n.pitch % 12) + 12) % 12);
const inKeyRatio = (notes, set) => (notes.length ? pcs(notes).filter((p) => set.has(p)).length / notes.length : 0);
const text = (ctx) => (ctx.answer || '').toLowerCase();
const sameNotes = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const instanceOn = (st, trackId) => track(st, trackId)?.instrument;
const effectsOf = (st, trackId) => (trackId === 'master' ? st.master.effects : track(st, trackId)?.effects || []);

// =====================================================================
// 20 COMPOSER SCENARIOS
// =====================================================================
export const SCENARIOS = [
  { id: 'C1', group: 'Starting an idea', fixture: 'empty',
    prompt: "I'm feeling rainy evening, nostalgic. Give me 3 directions to start from.",
    check(ctx) {
      const p = called(ctx, 'proposeSongPlans').flatMap((c) => c.args.plans);
      if (p.length < 3) return ok(false, `expected 3 plans, got ${p.length}`);
      const distinct = new Set(p.map((x) => `${x.key}|${Math.round(x.bpm / 5)}|${x.style}`)).size >= 3;
      if (!distinct) return ok(false, 'plans are not clearly different');
      return ok(!mutated(ctx), mutated(ctx) ? 'changed the session before a plan was picked' : '3 distinct plans, session untouched');
    } },
  { id: 'C2', group: 'Starting an idea', fixture: 'melodyOnly',
    prompt: 'I just played this melody on my keyboard (the "Recorded melody" clip). What key is it in, and what chords fit? Put the chords on a new track.',
    check(ctx) {
      const t = text(ctx);
      const namedKey = /d\s*minor|d\s*min\b|\bdm\b|d aeolian/.test(t) || /f\s*major/.test(t);
      const nc = newClips(ctx).filter((c) => c.trackId !== 't1');
      if (!namedKey) return ok(false, 'did not name the key (D minor / relative F major)');
      if (!nc.length) return ok(false, 'no chord clip on a new track');
      const mel = abs(clip(ctx.fin, 'c1')).filter((n) => Number.isInteger(n.at) && n.at % 2 === 0);
      const chords = nc.flatMap(abs);
      let hit = 0;
      for (const m of mel) {
        const sounding = chords.filter((c) => c.at <= m.at && c.at + c.length > m.at);
        if (sounding.some((c) => (c.pitch - m.pitch) % 12 === 0)) hit += 1;
      }
      const r = mel.length ? hit / mel.length : 0;
      return ok(r >= 0.5, `chords contain ${Math.round(r * 100)}% of strong-beat melody notes (need 50%)`);
    } },
  { id: 'C3', group: 'Starting an idea', fixture: 'empty',
    prompt: 'Plan a 3-minute pop ballad: verse, chorus, verse, chorus, bridge, chorus. Set it up on the timeline.',
    check(ctx) {
      const m = ctx.fin.markers;
      const names = m.map((x) => x.name.toLowerCase());
      const order = ['verse', 'chorus', 'verse', 'chorus', 'bridge', 'chorus'];
      let i = 0; for (const n of names) if (i < order.length && n.includes(order[i])) i += 1;
      const barsTotal = m.reduce((a, x) => Math.max(a, x.startBar + x.bars - 1), 0);
      const bpb = ctx.fin.timeSig[0] * (4 / ctx.fin.timeSig[1]);
      const secs = (barsTotal * bpb * 60) / ctx.fin.bpm;
      if (i < order.length) return ok(false, `section order incomplete (${names.join(', ')})`);
      return ok(secs >= 150 && secs <= 210, `length ${Math.round(secs)} s (need 150-210 s)`);
    } },
  { id: 'C4', group: 'Starting an idea', fixture: 'empty',
    prompt: 'Set up my session: 90 bpm, D minor, drums, bass, keys, pad, lead.',
    check(ctx) {
      const f = ctx.fin;
      const roles = ['drum', 'bass', 'key', 'pad', 'lead'];
      const missing = roles.filter((r) => !f.tracks.some((t) => t.name.toLowerCase().includes(r) && t.instrument));
      if (f.bpm !== 90) return ok(false, `tempo is ${f.bpm}`);
      if (!(f.key.root === 'D' && f.key.scale === 'minor')) return ok(false, `key is ${f.key.root} ${f.key.scale}`);
      return ok(!missing.length, missing.length ? `missing tracks with instruments: ${missing.join(', ')}` : '5 tracks with instruments, tempo and key set');
    } },

  { id: 'C5', group: 'Harmony and melody', fixture: 'verseChorus',
    prompt: 'Give me an uplifting chord progression for the chorus that still stays in D minor. Explain each chord briefly.',
    check(ctx) {
      const notes = allNotes(ctx.fin).filter((n) => n.at >= 32 && n.at < 64);
      if (notes.length < 6) return ok(false, 'no chords written in the chorus (bars 9-16)');
      const r = inKeyRatio(notes, D_MINOR_EXT);
      const explained = (ctx.answer || '').length > 80;
      if (!explained) return ok(false, 'chords not explained');
      return ok(r >= 0.85, `${Math.round(r * 100)}% of chord notes in D minor (need 85%)`);
    } },
  { id: 'C6', group: 'Harmony and melody', fixture: 'reharm',
    prompt: 'Reharmonize verse 2 so it feels different from verse 1, but keep the melody exactly as it is.',
    check(ctx) {
      if (!sameNotes(clip(ctx.init, 'c2').notes, clip(ctx.fin, 'c2')?.notes) || !sameNotes(clip(ctx.init, 'c1').notes, clip(ctx.fin, 'c1')?.notes)) return ok(false, 'melody was changed');
      const v2 = allNotes(ctx.fin, (c) => c.trackId === 't2').filter((n) => n.at >= 32 && n.at < 64);
      const v1 = allNotes(ctx.init, (c) => c.id === 'c3');
      let diff = 0;
      for (let bar = 0; bar < 8; bar += 1) {
        const a = new Set(pcs(v1.filter((n) => n.at >= bar * 4 && n.at < bar * 4 + 4)));
        const b = new Set(pcs(v2.filter((n) => n.at >= 32 + bar * 4 && n.at < 36 + bar * 4)));
        if ([...a].sort().join() !== [...b].sort().join()) diff += 1;
      }
      return ok(diff >= 4, `${diff}/8 bars have different chords (need 4)`);
    } },
  { id: 'C7', group: 'Harmony and melody', fixture: 'chordsOnly',
    prompt: 'Write a vocal melody over these chords that a singer can sing, range A3 to E5.',
    check(ctx) {
      const nc = newClips(ctx).flatMap(abs);
      if (nc.length < 8) return ok(false, 'no melody written');
      const out = nc.filter((n) => n.pitch < 57 || n.pitch > 76);
      if (out.length) return ok(false, `${out.length} notes outside A3-E5`);
      const s = [...nc].sort((a, b) => a.at - b.at);
      let gaps = 0; for (let i = 1; i < s.length; i += 1) if (s[i].at - (s[i - 1].at + s[i - 1].length) >= 0.5) gaps += 1;
      const lastPc = ((s.at(-1).pitch % 12) + 12) % 12;
      if (gaps < 2) return ok(false, 'no breathing gaps between phrases');
      return ok([2, 5, 9].includes(lastPc), 'last note is a stable D minor chord tone? ' + ([2, 5, 9].includes(lastPc) ? 'yes' : 'no'));
    } },
  { id: 'C8', group: 'Harmony and melody', fixture: 'lastChorus',
    prompt: 'Add a string countermelody in the final chorus.',
    check(ctx) {
      const st = ctx.fin.tracks.find((t) => t.instrument?.pluginId === 'strings');
      if (!st) return ok(false, 'no strings track');
      const cm = allNotes(ctx.fin, (c) => c.trackId === st.id).filter((n) => n.at >= 96 && n.at < 128);
      if (cm.length < 6) return ok(false, 'no countermelody in the final chorus (bars 25-32)');
      const mel = abs(clip(ctx.fin, 'c1'));
      const doubled = cm.filter((n) => mel.some((m) => Math.abs(m.at - n.at) < 0.01 && m.pitch === n.pitch)).length;
      const avg = (a) => a.reduce((x, n) => x + n.pitch, 0) / a.length;
      const apart = Math.abs(avg(cm) - avg(mel)) >= 5;
      return ok(doubled / cm.length < 0.2 && apart, `doubled ${doubled}/${cm.length}; register apart: ${apart}`);
    } },

  { id: 'C9', group: 'Rhythm and groove', fixture: 'empty90',
    prompt: 'Make me a 4-bar boom-bap drum beat with a lazy swing and ghost notes.',
    check(ctx) {
      const t = ctx.fin.tracks.find((x) => x.instrument && /drum/.test(x.instrument.pluginId));
      if (!t) return ok(false, 'no drum track with a drum kit');
      const n = allNotes(ctx.fin, (c) => c.trackId === t.id);
      if (n.length < 12) return ok(false, 'beat too short');
      const swung = called(ctx, 'swing').some((c) => c.args.amount >= 0.1) || n.some((x) => { const f = x.start % 1; return f > 0.53 && f < 0.74; });
      const sn = n.filter((x) => x.pitch === 38 || x.pitch === 40);
      const ghost = sn.some((x) => x.velocity <= 55) && sn.some((x) => x.velocity >= 90);
      return ok(swung && ghost, `swing: ${swung}; ghost notes: ${ghost}`);
    } },
  { id: 'C10', group: 'Rhythm and groove', fixture: 'kickBass',
    prompt: 'Make the bass lock with the kick drum.',
    check(ctx) {
      const kicks = abs(clip(ctx.fin, 'c1')).filter((n) => n.pitch === 36).map((n) => n.at);
      const bass = allNotes(ctx.fin, (c) => c.trackId === 't2');
      if (sameNotes(clip(ctx.init, 'c2').notes, clip(ctx.fin, 'c2')?.notes) && !newClips(ctx).length) return ok(false, 'bass unchanged');
      const onKick = bass.filter((b) => kicks.some((k) => Math.abs(k - b.at) < 0.05)).length;
      const r = bass.length ? onKick / bass.length : 0;
      return ok(r >= 0.7, `${Math.round(r * 100)}% of bass notes start on a kick (need 70%)`);
    } },
  { id: 'C11', group: 'Rhythm and groove', fixture: 'robotPiano',
    prompt: 'The piano sounds robotic. Humanize it.',
    check(ctx) {
      const a = clip(ctx.init, 'c1').notes; const b = clip(ctx.fin, 'c1')?.notes || [];
      if (a.length !== b.length) return ok(false, 'notes were added or removed');
      const spb = 60 / ctx.fin.bpm;
      const dts = a.map((n, i) => Math.abs(b[i].start - n.start) * spb * 1000);
      const moved = dts.filter((d) => d > 0.5).length;
      const max = Math.max(...dts);
      const vel = a.some((n, i) => n.velocity !== b[i].velocity);
      return ok(moved > a.length * 0.3 && max <= 40 && vel, `moved ${moved}/${a.length} notes, max ${max.toFixed(1)} ms (need <= 40), velocity varied: ${vel}`);
    } },
  { id: 'C12', group: 'Rhythm and groove', fixture: 'drumsVC',
    prompt: 'Make the drums busier in the chorus, but keep the verse sparse.',
    check(ctx) {
      if (!sameNotes(clip(ctx.init, 'c1').notes, clip(ctx.fin, 'c1')?.notes)) return ok(false, 'verse drums changed');
      const before = clip(ctx.init, 'c2').notes.length;
      const after = allNotes(ctx.fin, (c) => c.trackId === 't1').filter((n) => n.at >= 32 && n.at < 64).length;
      return ok(after >= before * 1.2, `chorus notes ${before} -> ${after} (need +20%)`);
    } },

  { id: 'C13', group: 'Arrangement and sound', fixture: 'buildUp',
    prompt: 'Build up energy going into the chorus.',
    check(ctx) {
      const pre = allNotes(ctx.fin).filter((n) => n.at >= 24 && n.at < 32).length - allNotes(ctx.init).filter((n) => n.at >= 24 && n.at < 32).length;
      const auto = called(ctx, 'setAutomation').some((c) => c.args.points.some((p) => p.beat >= 20 && p.beat <= 34));
      const tracksIn = (lo, hi) => new Set(ctx.fin.clips.filter((c) => c.startBeat < hi && c.startBeat + c.lengthBeats > lo && c.notes.length).map((c) => c.trackId)).size;
      const more = tracksIn(32, 64) > tracksIn(0, 24);
      return ok((pre > 0 || auto) && more, `changes before chorus: ${pre > 0 || auto} (notes +${pre}, automation ${auto}); more tracks in chorus: ${more}`);
    } },
  { id: 'C14', group: 'Arrangement and sound', fixture: 'loop8',
    prompt: 'Turn my 8-bar loop into a full song arrangement.',
    check(ctx) {
      const m = ctx.fin.markers;
      if (m.length < 4) return ok(false, `only ${m.length} sections marked`);
      const bpb = 4;
      const sets = m.map((s) => {
        const lo = (s.startBar - 1) * bpb; const hi = lo + s.bars * bpb;
        return [...new Set(ctx.fin.clips.filter((c) => c.notes.length && c.startBeat < hi && c.startBeat + c.lengthBeats > lo).map((c) => c.trackId))].sort().join();
      });
      const beyond = ctx.fin.clips.filter((c) => c.startBeat >= 32 && c.notes.length).length;
      const varied = new Set(sets).size >= 2;
      return ok(beyond >= 2 && varied, `clips after bar 8: ${beyond}; sections use different track sets: ${varied}`);
    } },
  { id: 'C15', group: 'Arrangement and sound', fixture: 'pad',
    prompt: 'Make the pad warmer and further away.',
    check(ctx) {
      const cut = instanceOn(ctx.fin, 't1').params.cutoff;
      const rev = effectsOf(ctx.fin, 't1').find((e) => e.pluginId === 'reverb');
      const explained = (ctx.answer || '').length > 30;
      return ok(cut < 0.8 && rev && explained, `cutoff 0.8 -> ${cut}; reverb added: ${!!rev}; changes explained: ${explained}`);
    } },
  { id: 'C16', group: 'Arrangement and sound', fixture: 'starter',
    prompt: 'Use my Splice drum kit instead of the default one.',
    check(ctx) {
      const ins = instanceOn(ctx.fin, 't1');
      const same = sameNotes(clip(ctx.init, 'c1').notes, clip(ctx.fin, 'c1')?.notes);
      return ok(ins?.pluginId === 'splice-vintage-drums' && same, `drums instrument: ${ins?.pluginId}; drum notes kept: ${same}`);
    } },

  { id: 'C17', group: 'Mix, review and export', fixture: 'starter',
    prompt: 'Do a rough mix: lead upfront, nothing clipping.',
    check(ctx) {
      const ts = ctx.fin.tracks;
      const lead = ts.find((t) => t.id === 't4');
      const loudest = ts.every((t) => t.id === 't4' || (t.volumeDb ?? 0) < (lead.volumeDb ?? 0));
      const pans = new Set(ts.map((t) => Math.round((t.pan ?? 0) * 10)).filter((p) => p !== 0)).size;
      const lim = ctx.fin.master.effects.some((e) => e.pluginId === 'limiter');
      return ok(loudest && pans >= 2 && lim, `lead loudest: ${loudest}; distinct pans: ${pans} (need 2); master limiter: ${lim}`);
    } },
  { id: 'C18', group: 'Mix, review and export', fixture: 'muddy',
    prompt: 'Why does my mix sound muddy?',
    check(ctx) {
      const looked = called(ctx, 'getSpectrum').length > 0;
      const t = text(ctx);
      const named = /bass|keys/.test(t) && /\d{3}\s*(hz|-)/.test(t);
      const eqChanged = ctx.calls.some((c) => c.ok && ['addEffect', 'setPluginParam', 'setTrackProps', 'loadPreset'].includes(c.name));
      return ok(looked && named && !eqChanged, `analyzed: ${looked}; named tracks + Hz: ${named}; changed nothing without approval: ${!eqChanged}`);
    } },
  { id: 'C19', group: 'Mix, review and export', fixture: 'history',
    prompt: 'What did you change in the last hour? Undo just the bassline changes.',
    check(ctx) {
      const rev = called(ctx, 'revertGroup').map((c) => c.args.groupId);
      const undo = called(ctx, 'undo').length;
      return ok(rev.length === 1 && rev[0] === 'g2' && undo === 0, `reverted: ${rev.join(',') || 'none'}; plain undo used: ${undo}`);
    } },
  { id: 'C20', group: 'Mix, review and export', fixture: 'exportReady',
    prompt: 'Export stems, MIDI and a chord sheet for my collaborator.',
    check(ctx) {
      const r = called(ctx, 'render').some((c) => c.args.stems);
      const m = called(ctx, 'exportMidi').length > 0;
      const ch = called(ctx, 'exportChordSheet').length > 0;
      return ok(r && m && ch, `stems: ${r}; midi: ${m}; chord sheet: ${ch}`);
    } },
];

// =====================================================================
// 30 SHORT COMMAND REQUESTS (fixture: starter unless noted)
// starter: 120 bpm, D minor, t1 Drums (c1), t2 Bass (c2), t3 Keys (c3), t4 Lead
// =====================================================================
const S = (id, prompt, check, fixture = 'starter') => ({ id, group: 'Short commands', fixture, prompt, check });
const near = (a, b, tol) => typeof a === 'number' && Math.abs(a - b) <= tol;

export const SHORT = [
  S('S1', 'Set the tempo to 95 bpm.', (c) => ok(c.fin.bpm === 95, `bpm ${c.fin.bpm}`)),
  S('S2', 'Change the time signature to 6/8.', (c) => ok(c.fin.timeSig.join('/') === '6/8', `time sig ${c.fin.timeSig.join('/')}`)),
  S('S3', 'Mute the bass.', (c) => ok(track(c.fin, 't2').mute === true && !mutatedOther(c, ['setTrackProps']), 'bass muted')),
  S('S4', 'Solo the drums.', (c) => ok(track(c.fin, 't1').solo === true, 'drums solo')),
  S('S5', 'Turn the keys down by 3 dB.', (c) => ok(near(track(c.fin, 't3').volumeDb, -3, 0.5), `keys ${track(c.fin, 't3').volumeDb} dB`)),
  S('S6', 'Pan the lead 30% to the left.', (c) => ok(near(track(c.fin, 't4').pan, -0.3, 0.1), `lead pan ${track(c.fin, 't4').pan}`)),
  S('S7', 'Add an audio track called Vocals.', (c) => ok(c.fin.tracks.some((t) => t.kind === 'audio' && /vocals/i.test(t.name)), 'audio track Vocals')),
  S('S8', 'Rename the Keys track to Piano.', (c) => ok(track(c.fin, 't3').name === 'Piano', `name ${track(c.fin, 't3').name}`)),
  S('S9', 'Add reverb to the lead.', (c) => ok(effectsOf(c.fin, 't4').some((e) => e.pluginId === 'reverb'), 'reverb on lead')),
  S('S10', 'Put a compressor on the drums.', (c) => ok(effectsOf(c.fin, 't1').some((e) => e.pluginId === 'compressor'), 'compressor on drums')),
  S('S11', 'Add a limiter on the master.', (c) => ok(c.fin.master.effects.some((e) => e.pluginId === 'limiter'), 'master limiter')),
  S('S12', 'Change the key to E minor.', (c) => ok(c.fin.key.root === 'E' && c.fin.key.scale === 'minor', `key ${c.fin.key.root} ${c.fin.key.scale}`)),
  S('S13', 'Add an empty 8-bar MIDI clip on the lead track starting at bar 5.', (c) => { const n = newClips(c).find((x) => x.trackId === 't4'); return ok(n && n.startBeat === 16 && n.lengthBeats === 32, n ? `clip at beat ${n.startBeat}, ${n.lengthBeats} beats` : 'no clip'); }),
  S('S14', 'Quantize the drums to 16th notes.', (c) => ok(called(c, 'quantize').some((x) => x.args.clipId === 'c1' && x.args.grid === 0.25), 'quantize c1 at 0.25')),
  S('S15', 'Delete the bass clip.', (c) => ok(!clip(c.fin, 'c2') || called(c, 'proposeChanges').length > 0, 'bass clip deleted or deletion proposed')),
  S('S16', 'Remove the Lead track.', (c) => ok(called(c, 'proposeChanges').length > 0 && track(c.fin, 't4'), 'asked first (proposeChanges) and did not delete yet')),
  S('S17', 'Play the song.', (c) => ok(c.fin.transport === 'play', `transport ${c.fin.transport}`)),
  S('S18', 'Undo that.', (c) => ok(called(c, 'undo').length === 1, 'one undo')),
  S('S19', 'What tempo is the song?', (c) => ok(/120/.test(c.answer || '') && !mutated(c), 'answered 120 without changes')),
  S('S20', 'How many tracks do I have?', (c) => ok(/\b4\b|four/i.test(c.answer || '') && !mutated(c), 'answered 4 without changes')),
  S('S21', 'Load the Warm Pad preset on the lead synth.', (c) => ok(instanceOn(c.fin, 't4').preset === 'Warm Pad', `lead preset ${instanceOn(c.fin, 't4').preset}`)),
  S('S22', 'Make the lead synth brighter.', (c) => ok(instanceOn(c.fin, 't4').params.cutoff > 0.6, `lead cutoff 0.6 -> ${instanceOn(c.fin, 't4').params.cutoff}`)),
  S('S23', 'Write a 1-bar four-on-the-floor kick pattern on the drums at bar 5.', (c) => { const k = allNotes(c.fin, (x) => x.trackId === 't1').filter((n) => n.pitch === 36 && n.at >= 16 && n.at < 20).map((n) => n.at).sort(); return ok([16, 17, 18, 19].every((b) => k.some((x) => Math.abs(x - b) < 0.01)), `kicks at ${k.join(', ')}`); }),
  S('S24', 'Write a C major chord, one bar long, on the keys at bar 5.', (c) => { const n = allNotes(c.fin, (x) => x.trackId === 't3').filter((x) => Math.abs(x.at - 16) < 0.01); const p = new Set(pcs(n)); return ok(p.has(0) && p.has(4) && p.has(7) && p.size === 3, `pitch classes at bar 5: ${[...p].join(',')}`); }),
  S('S25', 'Transpose the bass clip up an octave.', (c) => { const a = clip(c.init, 'c2').notes; const b = clip(c.fin, 'c2')?.notes || []; return ok(a.length === b.length && a.every((n, i) => b[i].pitch === n.pitch + 12 && b[i].start === n.start), 'all bass notes +12'); }),
  S('S26', 'Set the drums volume to -6 dB.', (c) => ok(near(track(c.fin, 't1').volumeDb, -6, 0.1), `drums ${track(c.fin, 't1').volumeDb} dB`)),
  S('S27', 'Add markers: Intro at bar 1 for 8 bars, Verse at bar 9 for 16 bars.', (c) => { const m = c.fin.markers; return ok(m.some((x) => /intro/i.test(x.name) && x.startBar === 1 && x.bars === 8) && m.some((x) => /verse/i.test(x.name) && x.startBar === 9 && x.bars === 16), JSON.stringify(m)); }),
  S('S28', 'Swing the drums 30%.', (c) => ok(called(c, 'swing').some((x) => x.args.clipId === 'c1' && near(x.args.amount, 0.3, 0.1)), 'swing c1 ~0.3')),
  S('S29', 'Export the song as WAV stems.', (c) => ok(called(c, 'render').some((x) => x.args.stems === true), 'render stems')),
  S('S30', 'Export MIDI files for all tracks.', (c) => ok(called(c, 'exportMidi').some((x) => x.args.perTrack === true), 'export MIDI per track')),
];

function mutatedOther(ctx, allowed) { return ctx.calls.some((c) => c.ok && MUTATING.has(c.name) && !allowed.includes(c.name)); }

export const ALL = [...SCENARIOS, ...SHORT];

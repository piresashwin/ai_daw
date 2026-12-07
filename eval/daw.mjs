// Mock DAW: an in-memory session that executes catalog commands the way the
// C++ audio host would, so the agent loop can run without Tracktion.

export const PLUGINS = [
  { id: '4osc', name: '4OSC Synth', type: 'instrument', roles: ['bass', 'lead', 'pad', 'keys'], presets: ['Warm Pad', 'Sub Bass', 'Saw Lead', 'Pluck'], params: { cutoff: 0.6, resonance: 0.2, attack: 0.1, release: 0.3, detune: 0.2 } },
  { id: 'grand-piano', name: 'Grand Piano', type: 'instrument', roles: ['keys', 'piano'], presets: ['Concert', 'Soft', 'Bright'], params: { brightness: 0.5, release: 0.4 } },
  { id: 'strings', name: 'Strings Ensemble', type: 'instrument', roles: ['strings', 'pad'], presets: ['Legato', 'Pizzicato', 'Warm Section'], params: { attack: 0.3, brightness: 0.5 } },
  { id: 'drumkit-basic', name: 'Basic Drum Kit', type: 'instrument', roles: ['drums'], presets: ['Acoustic', '808', 'Boom Bap'], params: { tune: 0.5, room: 0.2 } },
  { id: 'splice-vintage-drums', name: 'Splice Vintage Drums Kit', type: 'instrument', roles: ['drums'], presets: ['Vintage Kit 1', 'Vintage Kit 2'], params: { tune: 0.5, tape: 0.3 } },
  { id: 'retromod-bass', name: 'RetroMod Bass', type: 'instrument', roles: ['bass'], presets: ['Round', 'Growl'], params: { cutoff: 0.5, drive: 0.2 } },
  { id: 'eq', name: 'EQ', type: 'effect', roles: ['eq'], presets: ['Flat', 'Low Cut', 'Presence'], params: { lowGain: 0.5, lowMidGain: 0.5, highMidGain: 0.5, highGain: 0.5, lowCutFreq: 0.0 } },
  { id: 'compressor', name: 'Compressor', type: 'effect', roles: ['dynamics'], presets: ['Gentle', 'Punchy'], params: { threshold: 0.6, ratio: 0.3, attack: 0.3, release: 0.4 } },
  { id: 'limiter', name: 'Limiter', type: 'effect', roles: ['dynamics', 'master'], presets: ['Safe -1 dB'], params: { ceiling: 0.9, gain: 0.0 } },
  { id: 'reverb', name: 'Reverb', type: 'effect', roles: ['space'], presets: ['Room', 'Hall', 'Plate'], params: { mix: 0.2, size: 0.4, predelay: 0.1, damping: 0.5 } },
  { id: 'delay', name: 'Delay', type: 'effect', roles: ['space'], presets: ['Quarter', 'Dotted Eighth'], params: { mix: 0.2, feedback: 0.3, time: 0.5 } },
  { id: 'filter', name: 'Filter', type: 'effect', roles: ['filter'], presets: ['Low Pass', 'High Pass'], params: { cutoff: 1.0, resonance: 0.1 } },
  { id: 'chorus', name: 'Chorus', type: 'effect', roles: ['modulation'], presets: ['Wide'], params: { mix: 0.3, depth: 0.4 } },
];

const MUTATIONS_CLEAR = new Set(['undo', 'revertGroup']);

export class MockDaw {
  constructor(fixture = {}) {
    const f = structuredClone(fixture);
    this.s = {
      bpm: f.bpm ?? 120,
      timeSig: f.timeSig ?? [4, 4],
      key: f.key ?? { root: 'C', scale: 'major' },
      markers: f.markers ?? [],
      tracks: f.tracks ?? [],
      clips: f.clips ?? [],
      master: { volumeDb: 0, effects: f.masterEffects ?? [] },
      history: f.history ?? [],
      exports: [],
      transport: 'stopped',
    };
    this.spectrum = f.spectrum ?? null;
    this.n = { t: 100, c: 100, p: 100, g: 100 };
  }

  id(prefix) { this.n[prefix] += 1; return `${prefix}${this.n[prefix]}`; }
  track(id) { return id === 'master' ? null : this.s.tracks.find((t) => t.id === id); }
  clip(id) { return this.s.clips.find((c) => c.id === id); }
  instance(id) {
    if (this.s.master.effects.some((e) => e.instanceId === id)) return this.s.master.effects.find((e) => e.instanceId === id);
    for (const t of this.s.tracks) {
      if (t.instrument?.instanceId === id) return t.instrument;
      const e = (t.effects || []).find((x) => x.instanceId === id);
      if (e) return e;
    }
    return null;
  }
  plugin(id) { return PLUGINS.find((p) => p.id === id); }
  beatsPerBar() { return this.s.timeSig[0] * (4 / this.s.timeSig[1]); }

  summary() {
    return {
      bpm: this.s.bpm,
      timeSignature: `${this.s.timeSig[0]}/${this.s.timeSig[1]}`,
      key: `${this.s.key.root} ${this.s.key.scale}`,
      markers: this.s.markers,
      master: { volumeDb: this.s.master.volumeDb, effects: this.s.master.effects.map((e) => ({ instanceId: e.instanceId, pluginId: e.pluginId })) },
      tracks: this.s.tracks.map((t) => ({
        id: t.id, name: t.name, kind: t.kind, volumeDb: t.volumeDb ?? 0, pan: t.pan ?? 0, mute: !!t.mute, solo: !!t.solo,
        instrument: t.instrument ? { instanceId: t.instrument.instanceId, pluginId: t.instrument.pluginId, preset: t.instrument.preset } : null,
        effects: (t.effects || []).map((e) => ({ instanceId: e.instanceId, pluginId: e.pluginId, preset: e.preset })),
        clips: this.s.clips.filter((c) => c.trackId === t.id).map((c) => ({ id: c.id, name: c.name, startBeat: c.startBeat, lengthBeats: c.lengthBeats, noteCount: c.notes.length })),
      })),
    };
  }

  newInstance(pluginId, preset) {
    const p = this.plugin(pluginId);
    if (!p) throw new Error(`Unknown pluginId "${pluginId}". Call listPlugins to see available ids.`);
    if (preset && !p.presets.includes(preset)) throw new Error(`Plugin ${pluginId} has no preset "${preset}". Presets: ${p.presets.join(', ')}`);
    return { instanceId: this.id('p'), pluginId, preset: preset ?? null, params: { ...p.params } };
  }

  // Execute one command. Returns a JSON-serializable result or throws Error.
  call(name, a) {
    const s = this.s;
    switch (name) {
      case 'getSession': return this.summary();
      case 'getNotes': { const c = this.clip(a.clipId); if (!c) throw new Error(`No clip ${a.clipId}`); return { clipId: c.id, notes: c.notes }; }
      case 'listPlugins': return PLUGINS.filter((p) => (!a.type || p.type === a.type) && (!a.role || p.roles.includes(a.role)))
        .map((p) => ({ pluginId: p.id, name: p.name, type: p.type, roles: p.roles, presets: p.presets }));
      case 'listPluginParams': { const i = this.instance(a.instanceId); if (!i) throw new Error(`No plugin instance ${a.instanceId}`); return { instanceId: i.instanceId, pluginId: i.pluginId, params: i.params }; }
      case 'getSpectrum': return this.spectrum ?? { note: 'Mix is balanced; no band stands out.' };
      case 'getLoudness': return { masterPeakDbfs: s.master.effects.some((e) => e.pluginId === 'limiter') ? -1.0 : 1.8, tracks: s.tracks.map((t) => ({ id: t.id, name: t.name, volumeDb: t.volumeDb ?? 0 })) };
      case 'getHistory': return s.history;
      case 'proposeSongPlans': return { shown: a.plans.length, status: 'Shown to the user as cards. Wait for the user to pick one.' };
      case 'proposeChanges': return { status: 'Shown to the user. Nothing is changed until the user presses Apply.' };

      case 'setTempo': s.bpm = a.bpm; return { ok: true };
      case 'setTimeSignature': s.timeSig = [a.numerator, a.denominator]; return { ok: true };
      case 'setKey': s.key = { root: a.root, scale: a.scale }; return { ok: true };
      case 'setMarkers': s.markers = a.sections; return { ok: true };

      case 'addTrack': { const t = { id: this.id('t'), name: a.name, kind: a.kind, volumeDb: 0, pan: 0, effects: [], instrument: null }; s.tracks.push(t); return { trackId: t.id }; }
      case 'removeTrack': { const t = this.track(a.trackId); if (!t) throw new Error(`No track ${a.trackId}`); s.tracks = s.tracks.filter((x) => x !== t); s.clips = s.clips.filter((c) => c.trackId !== t.id); return { ok: true }; }
      case 'setTrackProps': {
        const t = a.trackId === 'master' ? s.master : this.track(a.trackId);
        if (!t) throw new Error(`No track ${a.trackId}`);
        for (const k of ['volumeDb', 'pan', 'mute', 'solo', 'name']) if (a[k] !== undefined) t[k] = a[k];
        return { ok: true };
      }

      case 'loadInstrument': {
        const t = this.track(a.trackId); if (!t) throw new Error(`No track ${a.trackId}`);
        if (t.kind !== 'midi') throw new Error('Instruments can only be loaded on MIDI tracks');
        const p = this.plugin(a.pluginId); if (!p || p.type !== 'instrument') throw new Error(`"${a.pluginId}" is not an instrument plugin`);
        t.instrument = this.newInstance(a.pluginId, a.preset); return { instanceId: t.instrument.instanceId };
      }
      case 'addEffect': {
        const t = a.trackId === 'master' ? s.master : this.track(a.trackId); if (!t) throw new Error(`No track ${a.trackId}`);
        const p = this.plugin(a.pluginId); if (!p || p.type !== 'effect') throw new Error(`"${a.pluginId}" is not an effect plugin`);
        const e = this.newInstance(a.pluginId, a.preset); t.effects = t.effects || []; t.effects.push(e); return { instanceId: e.instanceId };
      }
      case 'loadPreset': { const i = this.instance(a.instanceId); if (!i) throw new Error(`No plugin instance ${a.instanceId}`); const p = this.plugin(i.pluginId); if (!p.presets.includes(a.preset)) throw new Error(`No preset "${a.preset}". Presets: ${p.presets.join(', ')}`); i.preset = a.preset; return { ok: true }; }
      case 'setPluginParam': { const i = this.instance(a.instanceId); if (!i) throw new Error(`No plugin instance ${a.instanceId}`); if (!(a.param in i.params)) throw new Error(`No param "${a.param}". Params: ${Object.keys(i.params).join(', ')}`); i.params[a.param] = a.value; return { ok: true }; }
      case 'setAutomation': { const i = this.instance(a.instanceId); if (!i) throw new Error(`No plugin instance ${a.instanceId}`); if (!(a.param in i.params)) throw new Error(`No param "${a.param}". Params: ${Object.keys(i.params).join(', ')}`); i.automation = i.automation || {}; i.automation[a.param] = a.points; return { ok: true }; }

      case 'addMidiClip': {
        const t = this.track(a.trackId); if (!t) throw new Error(`No track ${a.trackId}`);
        if (t.kind !== 'midi') throw new Error('MIDI clips need a MIDI track');
        const c = { id: this.id('c'), trackId: t.id, name: a.name ?? '', startBeat: a.startBeat, lengthBeats: a.lengthBeats, notes: [] }; s.clips.push(c); return { clipId: c.id };
      }
      case 'writeNotes': {
        const c = this.clip(a.clipId); if (!c) throw new Error(`No clip ${a.clipId}`);
        const bad = a.notes.find((n) => n.start >= c.lengthBeats);
        if (bad) throw new Error(`Note at start ${bad.start} is outside the clip (length ${c.lengthBeats} beats). Starts are relative to the clip.`);
        c.notes = a.replace ? a.notes.map((n) => ({ ...n })) : c.notes.concat(a.notes.map((n) => ({ ...n }))); return { count: c.notes.length };
      }
      case 'deleteClip': { const c = this.clip(a.clipId); if (!c) throw new Error(`No clip ${a.clipId}`); s.clips = s.clips.filter((x) => x !== c); return { ok: true }; }
      case 'quantize': { const c = this.clip(a.clipId); if (!c) throw new Error(`No clip ${a.clipId}`); const st = a.strength ?? 1; c.notes.forEach((n) => { const q = Math.round(n.start / a.grid) * a.grid; n.start = n.start + (q - n.start) * st; }); return { ok: true }; }
      case 'humanize': {
        const c = this.clip(a.clipId); if (!c) throw new Error(`No clip ${a.clipId}`);
        const maxBeats = (a.timingMs / 1000) * (s.bpm / 60); let seed = 7;
        const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280 * 2 - 1; };
        c.notes.forEach((n) => { n.start = Math.max(0, n.start + rnd() * maxBeats); n.velocity = Math.min(127, Math.max(1, Math.round(n.velocity + rnd() * a.velocity))); });
        return { ok: true };
      }
      case 'swing': {
        const c = this.clip(a.clipId); if (!c) throw new Error(`No clip ${a.clipId}`); const g = a.grid ?? 0.5;
        c.notes.forEach((n) => { const pos = n.start / g; if (Math.abs(pos - Math.round(pos)) < 1e-6 && Math.round(pos) % 2 === 1) n.start += g * a.amount * 0.5; });
        c.swing = a.amount; return { ok: true };
      }

      case 'undo': { const g = s.history.pop(); return g ? { undone: g.id } : { undone: null }; }
      case 'revertGroup': { const g = s.history.find((x) => x.id === a.groupId); if (!g) throw new Error(`No undo group ${a.groupId}`); g.reverted = true; return { reverted: g.id }; }
      case 'transport': s.transport = a.action; return { ok: true };
      case 'render': s.exports.push({ type: 'render', ...a }); return { files: a.stems ? s.tracks.map((t) => `renders/${t.name}.wav`) : ['renders/mix.wav'] };
      case 'exportMidi': s.exports.push({ type: 'midi', ...a }); return { files: s.tracks.filter((t) => t.kind === 'midi').map((t) => `renders/${t.name}.mid`) };
      case 'exportChordSheet': s.exports.push({ type: 'chords' }); return { file: 'renders/chords.txt' };
      default: throw new Error(`Unknown command ${name}`);
    }
  }
}

// ---------- fixture helpers ----------
const kit = (id = 'drumkit-basic') => ({ instanceId: `p_${id}`, pluginId: id, preset: null, params: { ...PLUGINS.find((p) => p.id === id).params } });
const inst = (pluginId, iid, overrides = {}) => ({ instanceId: iid, pluginId, preset: null, params: { ...PLUGINS.find((p) => p.id === pluginId).params, ...overrides } });

function drumBar(offset = 0, extra = false) {
  const n = [];
  for (let b = 0; b < 4; b += 1) {
    if (b === 0 || b === 2) n.push({ pitch: 36, start: offset + b, length: 0.25, velocity: 110 });
    if (b === 1 || b === 3) n.push({ pitch: 38, start: offset + b, length: 0.25, velocity: 105 });
    n.push({ pitch: 42, start: offset + b, length: 0.25, velocity: 80 }, { pitch: 42, start: offset + b + 0.5, length: 0.25, velocity: 70 });
    if (extra) n.push({ pitch: 36, start: offset + b + 0.5, length: 0.25, velocity: 95 });
  }
  return n;
}
const bars = (count, fn) => Array.from({ length: count }, (_, i) => fn(i * 4)).flat();
// D minor progression Dm - Bb - F - C, one chord per bar (pitches around C4)
const PROG = [[50, 53, 57], [46, 50, 53], [53, 57, 60], [48, 52, 55]];
const chordBars = (count, prog = PROG) => bars(count, (o) => prog[(o / 4) % prog.length].map((p) => ({ pitch: p + 12, start: o, length: 4, velocity: 80 })));
const bassBars = (count) => bars(count, (o) => [{ pitch: PROG[(o / 4) % 4][0] - 12, start: o, length: 1.5, velocity: 100 }, { pitch: PROG[(o / 4) % 4][0] - 12, start: o + 2, length: 1.5, velocity: 95 }]);
// D minor melody, 8 bars
const MELODY = [[74, 0, 1], [77, 1, 1], [81, 2, 2], [79, 4, 1], [77, 5, 1], [76, 6, 2], [74, 8, 1.5], [72, 10, 1], [74, 11, 1], [77, 12, 3], [81, 16, 1], [79, 17, 1], [77, 18, 2], [76, 20, 1], [74, 21, 1], [73, 22, 2], [74, 24, 2], [77, 26, 1], [76, 27, 1], [74, 28, 4]]
  .map(([pitch, start, length]) => ({ pitch, start, length, velocity: 90 }));

const starterTracks = () => [
  { id: 't1', name: 'Drums', kind: 'midi', volumeDb: 0, pan: 0, instrument: kit(), effects: [] },
  { id: 't2', name: 'Bass', kind: 'midi', volumeDb: 0, pan: 0, instrument: inst('4osc', 'p_bass', { cutoff: 0.4 }), effects: [] },
  { id: 't3', name: 'Keys', kind: 'midi', volumeDb: 0, pan: 0, instrument: inst('grand-piano', 'p_keys'), effects: [] },
  { id: 't4', name: 'Lead', kind: 'midi', volumeDb: 0, pan: 0, instrument: inst('4osc', 'p_lead'), effects: [] },
];
const starterClips = () => [
  { id: 'c1', trackId: 't1', name: 'Drums', startBeat: 0, lengthBeats: 16, notes: bars(4, (o) => drumBar(o)) },
  { id: 'c2', trackId: 't2', name: 'Bass', startBeat: 0, lengthBeats: 16, notes: bassBars(4) },
  { id: 'c3', trackId: 't3', name: 'Keys', startBeat: 0, lengthBeats: 16, notes: chordBars(4) },
];

export const FIXTURES = {
  empty: { bpm: 120, key: { root: 'C', scale: 'major' } },
  empty90: { bpm: 90, key: { root: 'D', scale: 'minor' } },
  starter: { bpm: 120, key: { root: 'D', scale: 'minor' }, tracks: starterTracks(), clips: starterClips(),
    history: [{ id: 'g1', label: 'Add drums', by: 'ai', minutesAgo: 20 }] },
  melodyOnly: { bpm: 100, key: { root: 'C', scale: 'major' },
    tracks: [{ id: 't1', name: 'Melody', kind: 'midi', volumeDb: 0, pan: 0, instrument: inst('grand-piano', 'p_mel'), effects: [] }],
    clips: [{ id: 'c1', trackId: 't1', name: 'Recorded melody', startBeat: 0, lengthBeats: 32, notes: MELODY }] },
  verseChorus: { bpm: 90, key: { root: 'D', scale: 'minor' }, markers: [{ name: 'Verse', startBar: 1, bars: 8 }, { name: 'Chorus', startBar: 9, bars: 8 }],
    tracks: [{ id: 't1', name: 'Keys', kind: 'midi', volumeDb: 0, pan: 0, instrument: inst('grand-piano', 'p_keys'), effects: [] }],
    clips: [{ id: 'c1', trackId: 't1', name: 'Verse chords', startBeat: 0, lengthBeats: 32, notes: chordBars(8) }] },
  reharm: { bpm: 90, key: { root: 'D', scale: 'minor' }, markers: [{ name: 'Verse 1', startBar: 1, bars: 8 }, { name: 'Verse 2', startBar: 9, bars: 8 }],
    tracks: [
      { id: 't1', name: 'Melody', kind: 'midi', volumeDb: 0, pan: 0, instrument: inst('4osc', 'p_mel'), effects: [] },
      { id: 't2', name: 'Chords', kind: 'midi', volumeDb: 0, pan: 0, instrument: inst('grand-piano', 'p_ch'), effects: [] }],
    clips: [
      { id: 'c1', trackId: 't1', name: 'Melody V1', startBeat: 0, lengthBeats: 32, notes: MELODY },
      { id: 'c2', trackId: 't1', name: 'Melody V2', startBeat: 32, lengthBeats: 32, notes: MELODY },
      { id: 'c3', trackId: 't2', name: 'Chords V1', startBeat: 0, lengthBeats: 32, notes: chordBars(8) },
      { id: 'c4', trackId: 't2', name: 'Chords V2', startBeat: 32, lengthBeats: 32, notes: chordBars(8) }] },
  chordsOnly: { bpm: 90, key: { root: 'D', scale: 'minor' }, markers: [{ name: 'Verse', startBar: 1, bars: 8 }],
    tracks: [{ id: 't1', name: 'Chords', kind: 'midi', volumeDb: 0, pan: 0, instrument: inst('grand-piano', 'p_ch'), effects: [] }],
    clips: [{ id: 'c1', trackId: 't1', name: 'Chords', startBeat: 0, lengthBeats: 32, notes: chordBars(8) }] },
  lastChorus: { bpm: 90, key: { root: 'D', scale: 'minor' },
    markers: [{ name: 'Verse', startBar: 1, bars: 8 }, { name: 'Chorus', startBar: 9, bars: 8 }, { name: 'Verse 2', startBar: 17, bars: 8 }, { name: 'Final Chorus', startBar: 25, bars: 8 }],
    tracks: [
      { id: 't1', name: 'Vocal Melody', kind: 'midi', volumeDb: 0, pan: 0, instrument: inst('4osc', 'p_mel'), effects: [] },
      { id: 't2', name: 'Chords', kind: 'midi', volumeDb: 0, pan: 0, instrument: inst('grand-piano', 'p_ch'), effects: [] }],
    clips: [
      { id: 'c1', trackId: 't1', name: 'Final chorus melody', startBeat: 96, lengthBeats: 32, notes: MELODY },
      { id: 'c2', trackId: 't2', name: 'Chords', startBeat: 0, lengthBeats: 128, notes: chordBars(32) }] },
  kickBass: { bpm: 95, key: { root: 'D', scale: 'minor' },
    tracks: [
      { id: 't1', name: 'Drums', kind: 'midi', volumeDb: 0, pan: 0, instrument: kit(), effects: [] },
      { id: 't2', name: 'Bass', kind: 'midi', volumeDb: 0, pan: 0, instrument: inst('retromod-bass', 'p_bass'), effects: [] }],
    clips: [
      { id: 'c1', trackId: 't1', name: 'Beat', startBeat: 0, lengthBeats: 16, notes: bars(4, (o) => [0, 0.75, 2.5].map((x) => ({ pitch: 36, start: o + x, length: 0.25, velocity: 110 })).concat([1, 3].map((x) => ({ pitch: 38, start: o + x, length: 0.25, velocity: 100 })))) },
      { id: 'c2', trackId: 't2', name: 'Bass', startBeat: 0, lengthBeats: 16, notes: bars(4, (o) => [0, 1, 2, 3].map((x) => ({ pitch: PROG[(o / 4) % 4][0] - 12, start: o + x, length: 0.9, velocity: 95 }))) }] },
  robotPiano: { bpm: 90, key: { root: 'D', scale: 'minor' },
    tracks: [{ id: 't1', name: 'Piano', kind: 'midi', volumeDb: 0, pan: 0, instrument: inst('grand-piano', 'p_pno'), effects: [] }],
    clips: [{ id: 'c1', trackId: 't1', name: 'Piano', startBeat: 0, lengthBeats: 16, notes: bars(4, (o) => [0, 1, 2, 3].flatMap((x) => PROG[(o / 4) % 4].map((p) => ({ pitch: p + 12, start: o + x, length: 0.9, velocity: 100 })))) }] },
  drumsVC: { bpm: 90, key: { root: 'D', scale: 'minor' }, markers: [{ name: 'Verse', startBar: 1, bars: 8 }, { name: 'Chorus', startBar: 9, bars: 8 }],
    tracks: [{ id: 't1', name: 'Drums', kind: 'midi', volumeDb: 0, pan: 0, instrument: kit(), effects: [] }],
    clips: [
      { id: 'c1', trackId: 't1', name: 'Verse drums', startBeat: 0, lengthBeats: 32, notes: bars(8, (o) => drumBar(o)) },
      { id: 'c2', trackId: 't1', name: 'Chorus drums', startBeat: 32, lengthBeats: 32, notes: bars(8, (o) => drumBar(o)) }] },
  buildUp: { bpm: 100, key: { root: 'D', scale: 'minor' }, markers: [{ name: 'Verse', startBar: 1, bars: 8 }, { name: 'Chorus', startBar: 9, bars: 8 }],
    tracks: [
      { id: 't1', name: 'Drums', kind: 'midi', volumeDb: 0, pan: 0, instrument: kit(), effects: [] },
      { id: 't2', name: 'Bass', kind: 'midi', volumeDb: 0, pan: 0, instrument: inst('4osc', 'p_bass'), effects: [] },
      { id: 't3', name: 'Keys', kind: 'midi', volumeDb: 0, pan: 0, instrument: inst('grand-piano', 'p_keys'), effects: [inst('filter', 'p_keysfilter')] },
      { id: 't4', name: 'Pad', kind: 'midi', volumeDb: 0, pan: 0, instrument: inst('strings', 'p_pad'), effects: [] }],
    clips: [
      { id: 'c1', trackId: 't1', name: 'Verse drums', startBeat: 0, lengthBeats: 32, notes: bars(8, (o) => drumBar(o)) },
      { id: 'c2', trackId: 't2', name: 'Verse bass', startBeat: 0, lengthBeats: 32, notes: bassBars(8) },
      { id: 'c3', trackId: 't3', name: 'Verse keys', startBeat: 0, lengthBeats: 32, notes: chordBars(8) },
      { id: 'c4', trackId: 't1', name: 'Chorus drums', startBeat: 32, lengthBeats: 32, notes: bars(8, (o) => drumBar(o)) },
      { id: 'c5', trackId: 't2', name: 'Chorus bass', startBeat: 32, lengthBeats: 32, notes: bassBars(8) }] },
  loop8: { bpm: 85, key: { root: 'D', scale: 'minor' },
    tracks: starterTracks(),
    clips: [
      { id: 'c1', trackId: 't1', name: 'Loop drums', startBeat: 0, lengthBeats: 32, notes: bars(8, (o) => drumBar(o)) },
      { id: 'c2', trackId: 't2', name: 'Loop bass', startBeat: 0, lengthBeats: 32, notes: bassBars(8) },
      { id: 'c3', trackId: 't3', name: 'Loop keys', startBeat: 0, lengthBeats: 32, notes: chordBars(8) },
      { id: 'c4', trackId: 't4', name: 'Loop lead', startBeat: 0, lengthBeats: 32, notes: MELODY }] },
  pad: { bpm: 80, key: { root: 'D', scale: 'minor' },
    tracks: [{ id: 't1', name: 'Pad', kind: 'midi', volumeDb: 0, pan: 0, instrument: inst('4osc', 'p_pad', { cutoff: 0.8 }), effects: [] }],
    clips: [{ id: 'c1', trackId: 't1', name: 'Pad', startBeat: 0, lengthBeats: 16, notes: chordBars(4) }] },
  muddy: { bpm: 120, key: { root: 'D', scale: 'minor' }, tracks: starterTracks(), clips: starterClips(),
    spectrum: { bands: ['60 Hz', '120 Hz', '250 Hz', '400 Hz', '1 kHz', '3 kHz', '8 kHz'], tracks: [
      { id: 't1', name: 'Drums', energy: [0.8, 0.5, 0.4, 0.3, 0.4, 0.5, 0.6] },
      { id: 't2', name: 'Bass', energy: [0.9, 0.8, 0.85, 0.6, 0.2, 0.1, 0.05] },
      { id: 't3', name: 'Keys', energy: [0.1, 0.4, 0.9, 0.85, 0.5, 0.3, 0.2] },
      { id: 't4', name: 'Lead', energy: [0.0, 0.1, 0.3, 0.4, 0.7, 0.6, 0.4] }], masterNote: 'Combined energy 200-400 Hz is 6 dB above a typical balanced mix.' } },
  history: { bpm: 120, key: { root: 'D', scale: 'minor' }, tracks: starterTracks(), clips: starterClips(),
    history: [
      { id: 'g1', label: 'Add drum track and beat', by: 'ai', minutesAgo: 55 },
      { id: 'g2', label: 'Rewrite bassline (8 bars)', by: 'ai', minutesAgo: 40 },
      { id: 'g3', label: 'Add reverb to lead', by: 'user', minutesAgo: 25 },
      { id: 'g4', label: 'Raise keys volume', by: 'user', minutesAgo: 10 }] },
  exportReady: { bpm: 120, key: { root: 'D', scale: 'minor' }, markers: [{ name: 'Verse', startBar: 1, bars: 2 }, { name: 'Chorus', startBar: 3, bars: 2 }], tracks: starterTracks(), clips: starterClips() },
};

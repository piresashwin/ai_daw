// Command catalog exposed to the model as tools (OpenAI-compatible format).
// Mirrors the spec's command catalog + v1 additions + gaps found by the composer scenarios.

const note = {
  type: 'object',
  properties: {
    pitch: { type: 'integer', minimum: 0, maximum: 127, description: 'MIDI note number (60 = C4). Drums use General MIDI: 36 kick, 38 snare, 42 closed hat, 46 open hat, 49 crash, 45 low tom, 47 mid tom, 50 high tom.' },
    start: { type: 'number', minimum: 0, description: 'Start in beats, relative to the clip start (quarter note = 1 beat).' },
    length: { type: 'number', exclusiveMinimum: 0, description: 'Length in beats.' },
    velocity: { type: 'integer', minimum: 1, maximum: 127 },
  },
  required: ['pitch', 'start', 'length', 'velocity'],
};

const ROOTS = ['C', 'C#', 'Db', 'D', 'D#', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'G#', 'Ab', 'A', 'A#', 'Bb', 'B'];
const SCALES = ['major', 'minor', 'dorian', 'mixolydian', 'phrygian', 'lydian', 'harmonic minor'];

const defs = [
  // ---- Queries (never change the session) ----
  ['getSession', 'Get a summary of the session: tempo, key, time signature, markers, tracks with instruments/effects, clips (id, start, length, note count). Call this first when you need ids.', {}, [], false],
  ['getNotes', 'Get the MIDI notes of a clip.', { clipId: { type: 'string' } }, ['clipId'], false],
  ['listPlugins', 'List plugins available on this computer (instruments and effects) with role tags and preset names.', { type: { type: 'string', enum: ['instrument', 'effect'] }, role: { type: 'string' } }, [], false],
  ['listPluginParams', 'List the main parameters of a loaded plugin instance with current values (0..1).', { instanceId: { type: 'string' } }, ['instanceId'], false],
  ['getSpectrum', 'Analyze the mix: energy per frequency band for each track.', {}, [], false],
  ['getLoudness', 'Measure master peak (dBFS) and loudness per track.', {}, [], false],
  ['getHistory', 'List recent undo groups (id, label, who made it: user or ai, time).', {}, [], false],

  // ---- Proposals (shown to the user, change nothing) ----
  ['proposeSongPlans', 'Show one or more Song Plan cards for the user to choose from. Does not change the session.', {
    plans: {
      type: 'array', minItems: 1, items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          key: { type: 'string', description: 'e.g. "D minor"' },
          bpm: { type: 'number', minimum: 20, maximum: 300 },
          style: { type: 'string' },
          sections: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, bars: { type: 'integer', minimum: 1 }, chords: { type: 'array', items: { type: 'string' } } }, required: ['name', 'bars'] } },
          instruments: { type: 'array', items: { type: 'object', properties: { role: { type: 'string' }, pluginId: { type: 'string' }, preset: { type: 'string' } }, required: ['role'] } },
        },
        required: ['title', 'key', 'bpm', 'style'],
      },
    },
  }, ['plans'], false],
  ['proposeChanges', 'Show a proposal card listing changes for the user to Apply or Cancel. Use this BEFORE deleting tracks, removing user material, or for mix/EQ fixes the user only asked about.', {
    summary: { type: 'string' },
    changes: { type: 'array', minItems: 1, items: { type: 'object', properties: { description: { type: 'string' } }, required: ['description'] } },
  }, ['summary', 'changes'], false],

  // ---- Song-level commands ----
  ['setTempo', 'Set the song tempo.', { bpm: { type: 'number', minimum: 20, maximum: 300 } }, ['bpm'], true],
  ['setTimeSignature', 'Set the time signature.', { numerator: { type: 'integer', minimum: 1, maximum: 16 }, denominator: { type: 'integer', enum: [2, 4, 8, 16] } }, ['numerator', 'denominator'], true],
  ['setKey', 'Set the song key.', { root: { type: 'string', enum: ROOTS }, scale: { type: 'string', enum: SCALES } }, ['root', 'scale'], true],
  ['setMarkers', 'Replace the song sections shown on the timeline.', {
    sections: { type: 'array', minItems: 1, items: { type: 'object', properties: { name: { type: 'string' }, startBar: { type: 'integer', minimum: 1 }, bars: { type: 'integer', minimum: 1 } }, required: ['name', 'startBar', 'bars'] } },
  }, ['sections'], true],

  // ---- Tracks ----
  ['addTrack', 'Add a track. Returns trackId.', { kind: { type: 'string', enum: ['midi', 'audio', 'bus'] }, name: { type: 'string' }, color: { type: 'string' } }, ['kind', 'name'], true],
  ['removeTrack', 'Delete a track and everything on it. Ask with proposeChanges first.', { trackId: { type: 'string' } }, ['trackId'], true],
  ['setTrackProps', 'Change a track (or "master"): volume in dB, pan -1 (left) to 1 (right), mute, solo, name.', {
    trackId: { type: 'string' }, volumeDb: { type: 'number', minimum: -60, maximum: 12 }, pan: { type: 'number', minimum: -1, maximum: 1 }, mute: { type: 'boolean' }, solo: { type: 'boolean' }, name: { type: 'string' },
  }, ['trackId'], true],

  // ---- Plugins ----
  ['loadInstrument', 'Load (or replace) the instrument plugin on a MIDI track. Returns instanceId.', { trackId: { type: 'string' }, pluginId: { type: 'string' }, preset: { type: 'string' } }, ['trackId', 'pluginId'], true],
  ['addEffect', 'Add an effect plugin to a track or "master". Returns instanceId.', { trackId: { type: 'string' }, pluginId: { type: 'string' }, preset: { type: 'string' } }, ['trackId', 'pluginId'], true],
  ['loadPreset', 'Load a preset on a plugin instance.', { instanceId: { type: 'string' }, preset: { type: 'string' } }, ['instanceId', 'preset'], true],
  ['setPluginParam', 'Set a plugin parameter (normalized 0..1).', { instanceId: { type: 'string' }, param: { type: 'string' }, value: { type: 'number', minimum: 0, maximum: 1 } }, ['instanceId', 'param', 'value'], true],
  ['setAutomation', 'Write automation points for a plugin parameter (beats are absolute song positions, value 0..1).', {
    instanceId: { type: 'string' }, param: { type: 'string' },
    points: { type: 'array', minItems: 2, items: { type: 'object', properties: { beat: { type: 'number', minimum: 0 }, value: { type: 'number', minimum: 0, maximum: 1 } }, required: ['beat', 'value'] } },
  }, ['instanceId', 'param', 'points'], true],

  // ---- Clips and notes ----
  ['addMidiClip', 'Add an empty MIDI clip. startBeat is the absolute song position in beats (bar 1 = beat 0; in 4/4 bar N starts at beat (N-1)*4). Returns clipId.', {
    trackId: { type: 'string' }, startBeat: { type: 'number', minimum: 0 }, lengthBeats: { type: 'number', exclusiveMinimum: 0 }, name: { type: 'string' },
  }, ['trackId', 'startBeat', 'lengthBeats'], true],
  ['writeNotes', 'Write MIDI notes into a clip. replace=true replaces all existing notes; false adds to them.', {
    clipId: { type: 'string' }, notes: { type: 'array', minItems: 1, items: note }, replace: { type: 'boolean' },
  }, ['clipId', 'notes', 'replace'], true],
  ['deleteClip', 'Delete a clip.', { clipId: { type: 'string' } }, ['clipId'], true],
  ['quantize', 'Snap note starts in a clip to a grid (beats: 0.25 = 16th, 0.5 = 8th).', { clipId: { type: 'string' }, grid: { type: 'number', exclusiveMinimum: 0 }, strength: { type: 'number', minimum: 0, maximum: 1 } }, ['clipId', 'grid'], true],
  ['humanize', 'Add small random variation to note timing (ms) and velocity.', { clipId: { type: 'string' }, timingMs: { type: 'number', minimum: 0, maximum: 60 }, velocity: { type: 'integer', minimum: 0, maximum: 40 } }, ['clipId', 'timingMs', 'velocity'], true],
  ['swing', 'Delay off-beat notes for a swing feel. amount 0..1 (0.3 = 30% swing), grid in beats (0.5 = 8ths, 0.25 = 16ths).', { clipId: { type: 'string' }, amount: { type: 'number', minimum: 0, maximum: 1 }, grid: { type: 'number', enum: [0.25, 0.5] } }, ['clipId', 'amount'], true],

  // ---- History, transport, export ----
  ['undo', 'Undo the most recent undo group.', {}, [], true],
  ['revertGroup', 'Revert one earlier undo group by id, keeping later changes.', { groupId: { type: 'string' } }, ['groupId'], true],
  ['transport', 'Control playback.', { action: { type: 'string', enum: ['play', 'stop', 'record'] } }, ['action'], false],
  ['render', 'Render audio files.', { stems: { type: 'boolean' }, format: { type: 'string', enum: ['wav', 'mp3'] } }, ['stems'], false],
  ['exportMidi', 'Export MIDI files.', { perTrack: { type: 'boolean' } }, ['perTrack'], false],
  ['exportChordSheet', 'Export a chord chart by section.', {}, [], false],
];

export const TOOLS = defs.map(([name, description, properties, required]) => ({
  type: 'function',
  function: { name, description, parameters: { type: 'object', properties, required } },
}));

export const SCHEMAS = Object.fromEntries(defs.map(([name, , properties, required]) => [name, { type: 'object', properties, required }]));

// Tools that change the session (used to check "nothing changed until approved").
export const MUTATING = new Set(defs.filter((d) => d[4]).map((d) => d[0]));

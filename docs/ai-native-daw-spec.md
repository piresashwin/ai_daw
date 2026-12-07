# AI-Native DAW: System and Application Design Spec

Dec 7, 2026 · Ashwin

> Exported from the Claude Doc "AI-Native DAW: System and Application Design Spec". The two diagrams (system architecture, chat-to-engine sequence) live in the doc; text summaries are given here.

## Overview

The product is a desktop DAW where an AI agent operates the session through the same undoable commands a user's clicks do, built on the open-source Tracktion Engine with no changes to the engine itself.

**Goals**

- A user can type "add a drum track at 90 bpm in D minor" and see it happen on the timeline, and undo it in one step.
- Every AI output is editable: MIDI notes, clips and automation, never only a baked audio file.
- Audio never glitches because of AI work: models run outside the audio process.
- Runs on Windows x64 and Apple Silicon Macs (16 GB RAM baseline).

**Non-goals for v1**

- Changes to Tracktion Engine source code.
- Training our own music models.
- Real-time collaboration between users.
- Mobile or web-only versions.

**Chosen stack**

| Layer | Technology | Role |
| --- | --- | --- |
| Desktop shell | Tauri v2 | Window, installer, starts and stops the sidecars |
| UI | Angular + Tailwind, Canvas/WebGL for the timeline | Draws the session, captures user actions, chat panel |
| Brain | Node.js + TypeScript | AI agent, command routing, music tools; calls Qwen through our backend |
| Audio | Thin C++ host + Tracktion Engine (unchanged) | Playback, recording, plugins, mixing, project file |

## v1 scope: Qwen + DAW

v1 uses one AI model, Qwen3, called as a hosted API through our own small backend; the brain (Node.js) runs the agent loop and makes music by planning songs, loading instrument and effect plugins, and writing MIDI. No AI model runs on the user's machine in v1; audio generation (ACE-Step) and local models come later through a separate Python worker.

**Model**

| Item | Choice |
| --- | --- |
| Model | Qwen3 via a hosted provider API (OpenAI-compatible endpoint); model size picked in Milestone 0, Apache 2.0 weights |
| Access path | Brain → our backend → provider; the provider key never reaches the user's machine |
| Brain language | Node.js + TypeScript, sharing command types with the Angular UI |
| Reliable tool calls | Native tool calling with each command's JSON schema; the brain validates every call before running it |
| Fine-tuning | Not in v1; start with base Qwen3 + system prompt + examples, LoRA fine-tune once real usage data exists |
| Offline | Editing, playback and plugins work offline; AI features need internet |

**What the agent can do**

| Ability | How |
| --- | --- |
| Plan a song | Writes a Song Plan: key, tempo, sections with bar counts, chord progression per section, instrument per role, mood notes |
| Plan its own actions | Before changing the session, shows a step list ("add 4 tracks, load 3 instruments, write 8 bars of drums") with Apply / Edit / Cancel |
| Choose sounds | Picks an instrument plugin and preset per track from the plugin catalog |
| Compose | Writes MIDI notes per section: drums, bass, chords, melody |
| Shape sound | Adds effects (EQ, compressor, reverb, delay) and sets parameters and presets |
| Basic mix | Sets volume and pan per track |
| Revise | Takes feedback ("busier drums in the chorus") and changes only the affected clips |

**Music workflow**

1. User asks: "lo-fi track, 90 bpm, D minor, 2 minutes".
2. Agent writes a Song Plan and shows it as a card; the user edits or approves it.
3. Approved plan becomes timeline markers (Intro, Verse, Chorus…), tempo and key.
4. Agent creates one track per role and loads an instrument plugin with a fitting preset.
5. Agent writes MIDI clips section by section, so the user hears progress early.
6. Agent adds effects and a starting mix.
7. User listens and gives feedback; the agent revises in a new undo group.

**Plugins the agent can use**

- Built-in Tracktion Engine plugins work on every install with no setup (synth, sampler, EQ, compressor, reverb, delay, chorus).
- The user's VST3 plugins (and AU on macOS) after a scan, for example sample-based drum kits and bass instruments.
- The plugin catalog stores, per plugin: name, type (instrument or effect), role tags (drums, bass, keys, pad, lead), preset names, and the 10–20 parameters that matter (cutoff, attack, mix), so the agent never sees hundreds of raw parameters.
- Catalog entries come from the plugin scan plus hand-written profiles for the built-in plugins and popular third-party ones; unknown plugins are used with presets only.

# Part 1: System-level design

## System architecture

*Diagram (in the doc): "The brain is the only path from the UI and the AI to the engine".*

```
User's computer (Windows x64 or Apple Silicon Mac)
┌──────────────────────────────────────────────────────────────┐
│ Tauri app: window, installer, starts and restarts sidecars   │
│  ┌────────────────────────────────────────────────────────┐  │
│  │ Angular UI: timeline, piano roll, mixer, chat panel     │  │
│  └───────────────────────────┬────────────────────────────┘  │
│                    WebSocket, JSON                           │
│  ┌───────────────────────────▼──────┐  gRPC  ┌─────────────┐ │
│  │ Node brain (sidecar)             │◄──────►│ C++ audio   │ │
│  │ Gateway, agent, command router   │        │ host        │ │
│  │ Qwen client, plugin catalog,     │        │ Tracktion   │ │
│  │ music tools                      │        │ Engine      │ │
│  │ Owns: chat and AI notes          │        │ Owns: song  │ │
│  └───────────────────────────┬──────┘        └─────────────┘ │
└──────────────────────────────┼───────────────────────────────┘
                             HTTPS
                ┌──────────────▼───────────────────┐
                │ Our backend + Qwen API            │
                │ Holds the provider key, usage     │
                │ limits                            │
                └──────────────────────────────────┘
```

The UI never talks to the engine directly: clicks and AI decisions both become catalog commands in the brain, which sends them to the audio host over gRPC. The audio host owns the song, and the brain owns everything AI-related; in v1 the brain reaches Qwen through our backend, which holds the provider key, and later add-ons such as audio generation go through the same backend.

## Process model and lifecycle

The app runs as three OS processes so that a crash in the UI or the AI never stops playback or corrupts the project.

| Process | Binary | Started by | If it crashes |
| --- | --- | --- | --- |
| Tauri shell + webview | `daw-app` | User | App closes; audio host autosave protects the project |
| Node brain | `brain` sidecar (single exe built with Bun, Deno or Node SEA) | Tauri | Tauri restarts it; UI shows "AI offline", manual editing keeps working |
| C++ audio host | `audio-host` sidecar | Tauri | Tauri restarts it and reloads the last autosave; UI shows a recovery banner |

**Startup order**

1. Tauri starts `audio-host` with a free local port and a random session token as arguments.
2. `audio-host` loads Tracktion Engine, scans plugins from cache, then prints `READY <port>` on stdout.
3. Tauri starts `brain` with the audio host's port, its own port and the token.
4. `brain` connects to the audio host over gRPC, then prints `READY <port>`.
5. Tauri passes the brain's port and token to the webview; the UI opens its WebSocket.
6. The UI shows the last project, or an empty one.

**Health and shutdown**

- Both sidecars answer a `Ping` every 2 seconds; three missed pings mark it down and Tauri restarts it, at most 3 times a minute.
- On close, Tauri asks the brain to stop, then sends `Shutdown` to the audio host, which saves and exits; after 5 seconds Tauri kills what remains.
- The audio host autosaves the Edit every 60 seconds and after every AI command batch.

## Communication and protocols

The UI talks only to the brain, and the brain is the only client of the audio host, so every change (from a click or from the AI) goes through one path.

| Link | Protocol | Carries | Why |
| --- | --- | --- | --- |
| UI ⇄ brain | WebSocket, JSON | Commands, chat messages, state patches, progress events | Bi-directional, easy in Angular, streams AI tokens |
| Brain ⇄ audio host | gRPC over localhost (protobuf) | Typed commands, queries, event stream | Strict contract shared by C++ and Python, fast, codegen for both |
| Audio host → UI (meters) | Same WebSocket, relayed by brain at 30 Hz | Level meters, playhead position | Visual only; dropping frames is acceptable |
| Brain ⇄ our backend | HTTPS | Qwen chat and tool calls (streamed); later, generation jobs | Provider key stays on our server; usage limits per user |

**Message envelope (UI ⇄ brain)**

```json
{
  "id": "c-1042",
  "type": "command",
  "name": "addTrack",
  "params": { "kind": "midi", "name": "Drums" },
  "origin": "user",
  "undoGroup": "g-77"
}
```

- `type` is one of `command`, `result`, `event`, `chat`, `progress`, `error`.
- `origin` is `user` or `ai`; the UI tints AI-made clips and the history panel shows which actor did what.
- `undoGroup` ties several commands into one undo step (an AI answer that adds a track, a clip and a plugin undoes as one).

**Event stream (audio host → brain → UI)**

- The audio host emits `StateChanged` events with a path and new value whenever the Edit changes, whoever caused it.
- The UI never assumes a command worked; it renders from these events.
- Each event carries a monotonic `rev`, so a reconnecting UI asks for "everything since rev N".

## State and data ownership

The Tracktion Edit inside the audio host is the single source of truth; the UI and the brain hold read-only copies rebuilt from events.

| Data | Owner | Stored as | Notes |
| --- | --- | --- | --- |
| Song (tracks, clips, MIDI, plugins, automation, tempo) | Audio host | `.tracktionedit` (XML) | Tracktion's own format, backed by a `juce::ValueTree` |
| Undo history | Audio host | `juce::UndoManager` in memory | Every command writes through the UndoManager, so undo is free |
| AI provenance (prompt, model, seed per clip) | Audio host | Custom properties in the Edit's ValueTree | Saved inside the song file, travels with it |
| Chat history and agent memory | Brain | `project.ai.json` beside the Edit | Not needed to play the song |
| Generated and imported audio | Audio host | `audio/` folder in the project | Referenced by clips, never embedded |
| UI layout (zoom, open panels) | UI | `project.ui.json` | Cosmetic only |
| App settings, API keys | Tauri | OS keychain + settings file | Keys never sent to the UI |

**Project folder**

```
MySong/
  MySong.tracktionedit
  project.ai.json
  project.ui.json
  audio/
  incoming/
  renders/
```

**Rules**

- No process writes another process's files.
- The brain reads the song only through gRPC queries, never by parsing the XML.
- Large results (stems, generated audio) are written by the brain to its own `incoming/` folder first, then copied in by the audio host through an `importAudio` command, so the audio host stays the owner.

## Deployment and packaging

One installer per platform ships the Tauri app with both sidecars inside; no AI model ships with the app, because Qwen is called through our backend.

**Build pipeline (CI, per target)**

1. Build `audio-host` with CMake (Tracktion Engine and JUCE as git submodules).
2. Build `brain` (TypeScript) into one executable with Bun, Deno or Node SEA (agent, gRPC client, music tools).
3. Rename both with the Rust target triple, for example `audio-host-x86_64-pc-windows-msvc.exe` and `audio-host-aarch64-apple-darwin`, into `src-tauri/binaries/`.
4. Build the Angular app, then run `tauri build`, which bundles the binaries listed in `bundle.externalBin`.
5. Sign: Windows code-signing certificate; macOS Developer ID + notarization (sidecars must be signed too).

**Where models run**

| Model work | v1 location | Reason |
| --- | --- | --- |
| LLM agent (planning, tool calls) | Qwen API via our backend | No model download; small per-request cost |
| MIDI ideas (chords, drums, bass) | Same Qwen API + music_tools checks | Text-sized output, cheap per request |
| Stem separation | Later: Python worker (milestone 7) | Works offline on the user's own songs |
| Text-to-audio generation | Cloud GPU service | Needs large models and GPUs |

**Updates**

- Tauri updater plugin for the app; sidecars update with it (same version number).
- Always bump the app version on release: Windows NSIS installers have been reported to skip replacing a sidecar on a same-version reinstall.

## Non-functional requirements

Audio stability comes first, then responsiveness, then AI quality.

**Latency targets** (targets to validate in milestone 2, not measured yet)

| Path | Target |
| --- | --- |
| Click Play to sound starting | Under 50 ms |
| User command (e.g. mute) to UI updated | Under 100 ms |
| Meters and playhead refresh | 30 frames per second |
| Chat message to first AI token shown | Under 2 s |
| AI command batch applied to the Edit | Under 300 ms after the agent decides |
| Audio buffer | 256 samples default, never blocked by the UI or brain |

**Reliability**

- No AI or network code runs in the audio host.
- The audio thread never waits on a lock held by the message thread for gRPC work.
- Autosave every 60 s plus after each AI batch; crash recovery offers the newest autosave.

**Security**

- Sidecars listen on `127.0.0.1` only and reject calls without the per-launch session token.
- The agent can only call commands in the catalog; it cannot run shell commands or touch files outside the project folder.
- Users sign in to our backend; the brain holds only the user's session token (in the OS keychain), never a provider API key.
- Destructive AI actions (delete tracks, overwrite takes) ask the user to confirm in the UI.

**Licensing** (not legal advice; confirm before release)

| Component | Licence | What it means for us |
| --- | --- | --- |
| Tracktion Engine | GPLv3 or commercial | Closed-source release needs a Tracktion commercial licence |
| JUCE (used by Tracktion) | AGPLv3 or commercial JUCE licence, since JUCE 8 | Closed-source release also needs a paid JUCE licence; Tracktion's licence does not include it |
| Tauri, Angular, Node libraries, Qwen3 weights | MIT / Apache 2.0 | No restriction |
| MusicGen weights | CC-BY-NC 4.0 | Non-commercial only: dev and demos, not a paid product |
| Demucs | MIT (verify current repo) | Fine for commercial use |

Decision needed early: open-source the whole app under AGPLv3, or budget for both commercial licences. A model registry with a licence field blocks non-commercial models in commercial builds.

# Part 2: Application-level design

## UI application (Angular)

The UI is a thin renderer: it draws the session from a local store fed by brain events and turns every user action into a command.

**Feature modules**

| Module | Responsibility | Rendering |
| --- | --- | --- |
| `shell` | Layout, menus, command palette (Ctrl/Cmd+K), keyboard shortcuts | Angular + Tailwind |
| `transport` | Play, stop, record, loop, tempo, key, time signature, playhead | Angular |
| `timeline` | Tracks, clips, waveforms, selection, drag, zoom, scroll | Canvas 2D first, WebGL if needed |
| `piano-roll` | MIDI note editing for one clip | Canvas 2D |
| `mixer` | Faders, pan, mute/solo, plugin slots, meters | Angular + Canvas for meters |
| `browser` | Project audio, samples, presets | Angular |
| `ai-chat` | Chat panel, streaming answers, proposed-change cards with Apply/Undo | Angular |
| `history` | Undo list, showing whether the user or AI made each step | Angular |

**Core services**

- `BrainSocketService`: one WebSocket, reconnect with "since rev N", request/response matching by `id`.
- `CommandService`: the only way to change anything; builds envelopes, assigns `undoGroup`.
- `SessionStore` (Angular signals): normalized copy of tracks, clips, notes, plugins, keyed by id; updated only by `StateChanged` events.
- `MeterStream`: high-rate meter and playhead data kept outside the store so it never triggers change detection.

**Rendering rules**

- Timeline and meters draw in `requestAnimationFrame` loops on canvases; Angular change detection never runs per frame.
- Waveform peaks come from the audio host as pre-computed summaries per zoom level, never raw samples.
- AI-made clips get a subtle tint and a badge; hovering shows the prompt that made them.

## Brain application (Node.js + TypeScript)

The brain turns user and AI intent into catalog commands, and is the only place AI code lives.

**Modules**

| Module | Responsibility |
| --- | --- |
| `gateway` | WebSocket server (ws) for the UI; token check; envelope validation (Zod) |
| `command_router` | Validates a command against the catalog, assigns `undoGroup`, forwards to the audio host, returns the result |
| `engine_client` | gRPC client (@grpc/grpc-js + ts-proto types shared with the UI); subscribes to the audio host's event stream and relays it to the UI |
| `session_mirror` | Read-only copy of the song built from events, so the agent can answer "what's on track 3?" without a round trip |
| `agent` | LLM loop: system prompt, session summary, tool definitions generated from the catalog, plan, call tools, stream text |
| `tools` | One TypeScript function per catalog command, plus composite tools (`makeDrumPattern`, `suggestChords`) that expand into several commands |
| `model_services` | Adapters per model behind one interface: `separate_stems`, `generate_midi`, `generate_audio`; in v1 only a stub; from milestone 7 they call the Python worker |
| `jobs` | Background queue for long work (stems, audio generation) with progress events and cancel |
| `registry` | Model list with version, licence, local/cloud, and whether it may be used in commercial builds |
| `store` | Reads and writes `project.ai.json` (chat, agent notes, job history) |

**Agent rules**

- The agent sees tools only from the catalog; adding a command to the catalog makes it available to both UI and AI.
- Each AI answer runs inside one `undoGroup`, so one Undo removes everything it did.
- Plans that delete or overwrite user material are sent to the UI as a proposal card and wait for Apply.
- Musical content the agent writes (notes, chords, drum hits) goes in as MIDI clips the user can edit.
- The LLM provider sits behind an interface so the cloud model can be swapped without touching tools.

**v1 modules added for Qwen + plugins**

| Module | Responsibility |
| --- | --- |
| `llm_runtime` | Client for Qwen through our backend (OpenAI-compatible API via the openai npm SDK): streaming, tool definitions from the catalog, JSON-schema validation of every tool call, retries and timeouts |
| `planner` | Builds and validates Song Plans and action plans; turns an approved plan into commands |
| `plugin_catalog` | Builds the catalog from the audio host's plugin scan, merges hand-written profiles, answers "best instrument for role X" |
| `music_tools` | Composite tools the agent calls: `writeDrumPattern`, `writeChordProgression`, `writeBassline`, `writeMelody`; built on Tonal.js, they check scale, range and timing before emitting `writeNotes` |

## Cloud backend (v1)

A small server we run sits between every brain and the Qwen provider, so the provider key, usage limits and provider choice stay under our control.

| Part | Responsibility |
| --- | --- |
| Auth | User sign-in; issues the session token the brain stores in the OS keychain |
| LLM proxy | Forwards chat requests with tools to the Qwen provider, streams the answer back; adds the provider key on the server |
| Usage and limits | Counts tokens per user, enforces plan limits, logs cost per request |
| Provider switch | Provider and model name are server config, so changing provider or Qwen size needs no app update |
| Later | Audio generation jobs (ACE-Step) and file hand-off for long jobs |

- Stack: Node.js + TypeScript, same as the brain, on any small cloud host.
- During development the brain may call the provider directly with a developer key in a local `.env` file; release builds always go through the backend.

## Audio host application (C++)

The audio host is a small headless C++ program that wraps Tracktion Engine and exposes it as a gRPC service; it holds no business logic.

**Modules**

| Module | Responsibility |
| --- | --- |
| `main` | Parses port and token, starts the JUCE message loop with no window, prints `READY <port>` |
| `EngineHost` | Owns `tracktion::Engine`, device setup (ASIO/WASAPI on Windows, CoreAudio on Mac), plugin scanning and cache |
| `EditSession` | Owns the current `Edit`: create, load, save, autosave, render to file |
| `CommandService` (gRPC) | One handler per catalog command; each hops to the JUCE message thread, applies the change through the Edit's `UndoManager`, returns ids |
| `QueryService` (gRPC) | Read calls: list tracks, clip details, notes in a range, waveform peaks |
| `EventPublisher` | Listens to the Edit's `ValueTree` and streams `StateChanged` events with a rising `rev` |
| `MeterTap` | Reads level meters and playhead position on a timer, sends them at 30 Hz |

**Threading**

- gRPC calls arrive on gRPC worker threads and are queued to the JUCE message thread; Tracktion's model is only touched there.
- The audio thread belongs to Tracktion; the host never adds work to it.
- Each gRPC call waits for its message-thread job with a timeout (2 s) and returns an error instead of blocking forever.

**Size target**

A few thousand lines at most. Anything that is not "translate a command into a Tracktion call" belongs in the brain.

## Command catalog (v1)

The catalog is one protobuf file (`commands.proto`) that generates the C++ handlers' interface, the Python client, the agent's tool list and the UI's TypeScript types.

| Command | Key params | Returns | Undoable |
| --- | --- | --- | --- |
| `newProject` / `openProject` / `saveProject` | path | project id | No |
| `setTempo` | bpm, at (beat, optional) | ok | Yes |
| `setTimeSignature` | numerator, denominator | ok | Yes |
| `setKey` | root, scale | ok | Yes |
| `addTrack` | kind (audio, midi, bus), name, index | trackId | Yes |
| `removeTrack` | trackId | ok | Yes (AI must ask first) |
| `setTrackProps` | trackId, volume, pan, mute, solo, name, color | ok | Yes |
| `addMidiClip` | trackId, startBeat, lengthBeats, name | clipId | Yes |
| `writeNotes` | clipId, notes[pitch, startBeat, lengthBeats, velocity], replace | count | Yes |
| `importAudio` | trackId, filePath, startBeat | clipId | Yes |
| `moveClip` / `resizeClip` / `deleteClip` | clipId, start, length | ok | Yes |
| `addPlugin` | trackId, pluginId, slot | pluginId | Yes |
| `setPluginParam` | pluginId, param, value | ok | Yes |
| `setAutomation` | paramRef, points[beat, value] | ok | Yes |
| `transport` | play, stop, record, loop range, position | ok | No |
| `render` | range, format, stems (bool) | file paths | No |
| `undo` / `redo` | steps | ok | n/a |
| `beginGroup` / `endGroup` | groupId, label | ok | n/a |

**Queries:** `getSession` (summary for the agent), `getTrack`, `getClip`, `getNotes`, `getPeaks`, `listPlugins`, `getEventsSince(rev)`.

**Events:** `StateChanged`, `TransportChanged`, `Meters`, `JobProgress` (brain only), `Error`.

**v1 additions for plugins and plans**

| Command | Key params | Returns | Undoable |
| --- | --- | --- | --- |
| `scanPlugins` | formats (VST3, AU), rescan | count | No |
| `loadInstrument` | trackId, pluginId, preset | pluginId | Yes |
| `addEffect` | trackId, pluginId, preset, position | pluginId | Yes |
| `loadPreset` | pluginId, presetName | ok | Yes |
| `setMarkers` | sections[name, startBar, bars] | ok | Yes |
| `previewRender` | range | temp file path | No |

**Queries:** `listPluginParams(pluginId)`, `listPresets(pluginId)`, `getMarkers`.

## Key flow: "add a drum track at 90 bpm"

*Diagram (in the doc): "One chat message becomes one undo group in the engine".*

```
Angular UI      Node brain             Audio host        Qwen API
    |  chat: add drums  |                    |                   |
    |------------------>|  prompt + session + tools              |
    |                   |--------------------------------------->|
    |                   |            4 tool calls                |
    |                   |<---------------------------------------|
    |                   | 4 commands, one undo group             |
    |                   |------------------->|  (setTempo, addTrack,
    |                   | StateChanged events|   addMidiClip, writeNotes)
    |                   |<-------------------|                   |
    | events + reply    |                    |                   |
    |<------------------|                    |                   |
    | user presses Undo once                 |                   |
    |------------------>| undo whole group   |                   |
    |                   |------------------->|                   |
```

The brain sends Qwen (through our backend) the request with a session summary and the catalog as tools, then sends the four resulting commands to the audio host inside one undo group. The UI updates only from the audio host's events, so a single Undo removes the tempo change, track, clip and notes together.

## Composer scenarios and acceptance criteria

These 20 requests are the acceptance tests for v1 and the Milestone 0 evaluation set: each passes only when its "Satisfied when" check holds. Full list: `research/02-composer-scenarios.md`.

**Starting an idea**

| # | Composer asks | DAW should | Satisfied when |
| --- | --- | --- | --- |
| 1 | "I'm feeling rainy evening, nostalgic. Give me 3 directions to start from." | Show 3 Song Plan cards (key, tempo, style, instruments), each with an 8-bar preview | The 3 plans clearly differ in key, tempo or feel; nothing is added to the session until one is picked |
| 2 | "I just played this melody on my keyboard. What key is it, and what chords fit?" | Detect the key, offer 2–3 chord progressions as MIDI clips under the melody | The key is named; chords contain the melody's strong-beat notes |
| 3 | "Plan a 3-minute pop ballad: verse, chorus, verse, chorus, bridge, chorus." | Write markers, bar counts, tempo and chords per section | Total length is about 3:00 at the chosen tempo; sections can be dragged on the timeline |
| 4 | "Set up my session: 90 bpm, D minor, drums, bass, keys, pad, lead." | Create 5 named, colored tracks, each with an instrument loaded | Play makes sound on every track; tempo and key are set |

**Harmony and melody**

| # | Composer asks | DAW should | Satisfied when |
| --- | --- | --- | --- |
| 5 | "Give me an uplifting chorus progression that still stays in D minor." | Write a chord clip, possibly borrowing a chord, and explain each choice in one line | Every chord is in key or explained; notes move smoothly between chords |
| 6 | "Reharmonize verse 2 so it feels different but keep the melody." | Change the chords only | Melody untouched; at least half the chords change; melody still sounds right |
| 7 | "Write a melody a singer can sing, range A3 to E5." | Write melody MIDI over the chords | Every note in range; phrases leave gaps to breathe and end on stable notes |
| 8 | "Add a string countermelody in the last chorus." | Write a second line in a different register | Moves when the main melody holds; never doubles it; stays out of its range |

**Rhythm and groove**

| # | Composer asks | DAW should | Satisfied when |
| --- | --- | --- | --- |
| 9 | "Boom-bap drums, lazy swing, with ghost notes." | Write a drum clip with swing and soft extra snare hits | Off-beats pushed late; ghost notes much quieter than the main snare |
| 10 | "Make the bass lock with the kick." | Rewrite the bass rhythm to follow the kick | Bass notes start on kick hits; chord roots on downbeats |
| 11 | "The piano sounds robotic. Humanize it." | Add small random timing and velocity changes | Changes stay within a few milliseconds; one Undo restores the original |
| 12 | "Busier drums in the chorus, keep the verse sparse." | Edit chorus drum clips only | Only chorus clips change; the verse is identical to before |

**Arrangement and sound**

| # | Composer asks | DAW should | Satisfied when |
| --- | --- | --- | --- |
| 13 | "Build energy into the chorus." | Add a drum fill, a filter sweep and an extra layer before the chorus | The last 1–2 bars before the chorus change; the chorus has more active tracks than the verse |
| 14 | "Turn my 8-bar loop into a full song." | Create sections from the loop, dropping or adding parts in each | No two sections are exact copies; intro and breakdown use fewer tracks |
| 15 | "Make the pad warmer and further away." | Lower the filter cutoff, add reverb with pre-delay | Changed settings listed in plain words; an A/B toggle compares before and after |
| 16 | "Use my Splice drum kit instead of the default." | Find the kit in the plugin catalog and swap it, keeping the MIDI | Kick still plays a kick, snare a snare; no notes lost |

**Mix, review and export**

| # | Composer asks | DAW should | Satisfied when |
| --- | --- | --- | --- |
| 17 | "Rough mix: lead upfront, nothing clipping." | Set volumes and pan, add gentle limiting on the master | Master peak below -1 dBFS; lead is the loudest part; instruments spread left to right |
| 18 | "Why does my mix sound muddy?" | Analyze the audio, name tracks and frequency range, propose EQ fixes | Names specific tracks and a range (e.g. 200–400 Hz); nothing changes until Apply |
| 19 | "What did you change in the last hour? Undo just the bassline changes." | Show history split by user and AI, undo one group | Only the bassline reverts; later changes stay |
| 20 | "Export stems, MIDI and a chord sheet for my collaborator." | Render a WAV and a MIDI file per track, plus a chord chart by section | All files start at bar 1; the chord sheet matches the song plan |

**Gaps these scenarios add to the plan**

| Scenario | Missing piece | Effort |
| --- | --- | --- |
| 1 | Preview a plan without changing the session (temporary scratch Edit) | Medium |
| 2 | MIDI recording from a keyboard, plus key detection | Low |
| 9, 11 | `quantize`, `swing`, `humanize` commands | Low |
| 15 | A/B compare of plugin settings | Low |
| 17, 18 | `getLoudness` and `getSpectrum` queries from the audio host | Medium |
| 19 | Selective undo: Tracktion's undo history is linear, so undoing an older group while keeping newer changes needs a custom `revertGroup` command | High |
| 20 | `exportMidi` command and chord sheet export | Low |

# Part 3: Delivery

## Milestones and build order

Each milestone ends with something you can click; AI arrives only after the UI → brain → engine path works.

**Milestone 0 (before 1): model check.** Call two or three Qwen3 sizes through the provider API against the 20 composer scenarios (plus 30 short command requests) with the command catalog as tools; record valid tool-call rate, response time and cost per request. Pick the smallest model with at least 90% valid calls.

| # | Milestone | Done when |
| --- | --- | --- |
| 1 | Skeleton | Tauri window shows the Angular shell; a Play button exists |
| 2 | Audio path | `audio-host` sidecar starts; Play makes sound through Tracktion via brain and gRPC; latency targets measured |
| 3 | Command layer | `addTrack`, `setTempo`, `addMidiClip`, `writeNotes`, undo/redo work from the UI; events drive the UI store |
| 4 | Chat agent | "Add a drum track at 90 bpm" creates it; one Undo removes it |
| 5 | Timeline | Canvas timeline and piano roll draw tracks, clips and notes live; drag and resize send commands |
| 6 | AI composer | Agent writes a Song Plan, loads instrument and effect plugins per track, and writes editable MIDI per section |
| 7 | Stems + remake helper | Drop in a song: stems, tempo, key and chords detected; a guide arrangement is laid out |
| 8 | Packaging | Signed installers for Windows x64 and Apple Silicon, with auto-update |

Milestone 4 is the smallest version of the product: an AI that drives a real DAW.

## Risks and open questions

Licensing is the risk to settle first, because it decides whether the app can be sold closed-source at all.

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Tracktion (GPLv3) + JUCE (AGPLv3) force open-sourcing | Business model | Decide open-source vs paid licences before milestone 3; price both commercial licences |
| Canvas timeline too slow in WebKit (macOS webview) | Laggy editing | Prototype a 50-track, 10-minute timeline in milestone 5; fall back to WebGL or Electron |
| Qwen API cost, rate limits or outage | AI features slow, costly or down | Per-user limits in the backend; provider set by server config; a second provider as fallback; editing never depends on AI |
| gRPC calls blocking the JUCE message thread | UI freezes, missed events | Short handlers, 2 s timeouts, batch commands inside groups |
| Agent makes unwanted changes | Lost trust | Undo groups, proposal cards for destructive actions, visible AI badges |
| Model licences change or forbid commercial use | Feature pulled | Registry with licence field; adapters so a model can be swapped |
| C++ skill gap on the team | Slow milestones 2–3 | Keep the host tiny; lean on Tracktion's examples (DemoRunner) |

**Open questions**

- [ ] Open-source (AGPLv3) or closed-source with commercial Tracktion and JUCE licences?
- [ ] Which cloud LLM and audio-generation providers, and who pays per user (subscription vs bring-your-own-key)?
- [ ] VST3 only, or also AU on macOS in v1?
- [ ] v1 AI needs internet: is an offline AI mode (local model) needed later?
- [ ] Project format: keep `.tracktionedit` as-is, or wrap it in our own container file?

## Sources

- [Tauri v2: Embedding external binaries (sidecars)](https://v2.tauri.app/develop/sidecar)
- [Tauri issue #15134: NSIS sidecar not replaced on same-version reinstall](https://github.com/tauri-apps/tauri/issues/15134)
- [Tracktion Engine repository and licence](https://github.com/Tracktion/tracktion_engine/)
- [Tracktion Engine: Edit file operations](https://tracktion.github.io/tracktion_engine/tracktion__EditFileOperations_8h.html)
- [JUCE licensing (AGPLv3 or JUCE licence)](https://forum.juce.com/t/do-i-need-the-starter-or-indie-licence/69021)
- [MusicGen model card (weights CC-BY-NC 4.0)](https://facebookresearch.github.io/audiocraft/model_cards/MUSICGEN_MODEL_CARD.html)

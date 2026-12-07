# AI-Native DAW: Prototype Design Document

Dec 7, 2026 · Ashwin

> Markdown copy of the Claude Doc "AI-Native DAW: Prototype Design Document". The roadmap diagram lives in the doc; a text version is below.

## Purpose

Six small prototypes (P0–P5) prove, one risk at a time, that a chat message can drive real Tracktion Engine audio through the planned stack; the last one, P5, is the first end-to-end demo of the product.

**What the prototypes must prove**

| Question | Answered by |
| --- | --- |
| Can a local or hosted model call DAW commands reliably? | P0 Model check |
| Can a headless C++ host run Tracktion Engine and take commands from another process? | P1 Audio host spike |
| Can a Node brain turn commands into engine changes, with undo groups and live events? | P2 Brain and command layer |
| Can the agent loop work against the real engine, not just the mock? | P3 Chat agent |
| Can a Tauri + Angular UI start the sidecars, show tracks and stay responsive? | P4 UI shell |
| Can the agent plan a song, load plugins and write MIDI that sounds right? | P5 AI composer slice |

**Ground rules**

- Each prototype is a working program with a short demo script, not a slide.
- Prototypes follow the system spec ("AI-Native DAW: System and Application Design Spec") unless a section here says otherwise; any departure is listed under Risks, decisions and next actions.
- Code that proves an idea may be thrown away; the shared contracts (command catalog, envelope) are kept and grow into the product.
- Windows x64 is the first target, because that is the main dev machine; macOS follows after P4.
- The 20 composer scenarios and 30 short commands from P0 are the shared acceptance set for P3 and P5.

## Prototype roadmap

```
Engine (C++)              [P1 Audio host]──────────┐
                                                    ▼
Brain (Node)   [P0 Model check] → [P2 Brain] → [P3 Chat agent] → [P5 AI composer]
                                       │                               ▲
UI (Angular)                           └──────► [P4 UI shell] ─────────┘
```

P1 (C++) is the longest and riskiest prototype, so P2 and P4 are built against the mock engine at the same time; P3 needs both the real engine from P1 and a model that passed P0, and P5 brings everything together. P0 must reach 90% valid tool calls before P3.

## Repository layout

All prototypes live in one repository at `C:\apps\personal\daw`, so the contracts are shared by path, not copied.

```
daw/
  docs/                 specs and this document (Markdown copies)
  research/             research notes, composer scenarios
  contracts/            command catalog (JSON schema), envelope, generated TS types   [kept]
  eval/                 P0 model check (exists)
  audio-host/           P1 C++ host: CMake project, Tracktion Engine + JUCE as git submodules
  brain/                P2/P3/P5 Node + TypeScript: gateway, agent, tools, music_tools
  app/                  P4 Tauri v2 + Angular UI
    src-tauri/          Tauri config, sidecar binaries
    src/                Angular app
  tools/                scripts: build sidecars, run all, demo scripts
  package.json          npm workspaces: contracts, brain, app
```

- `eval/` reuses `contracts/` once it exists, so the model check and the real brain always test the same tool list.
- `audio-host/` keeps Tracktion Engine and JUCE as git submodules pinned to a known version.
- One command, `npm run dev`, starts the audio host, the brain and the UI together (from P4 on).

## Shared contracts

The command catalog is written once, as JSON Schema in `contracts/`, and everything else is generated from it: the agent's tool list, the brain's validators, the UI's TypeScript types and the C++ host's request parsing.

**Prototype transport (departure from the spec)**

The spec uses gRPC between the brain and the audio host. For P1–P5 the link is plain JSON over local HTTP instead, because building gRPC for C++ on Windows is slow to set up and gains nothing while there is one client.

| Link | Prototype | Product (spec) |
| --- | --- | --- |
| Brain → audio host commands | `POST /command` with the envelope as JSON | gRPC `CommandService` |
| Audio host → brain events | `GET /events` as Server-Sent Events | gRPC event stream |
| UI ⇄ brain | WebSocket, JSON envelope | Same |
| Brain → model | OpenAI-compatible HTTP (LM Studio or provider) | Same, via our backend |

The message shapes stay identical, so moving to gRPC later changes only the two transport adapters.

**Command envelope**

```json
{
  "id": "c-1042",
  "name": "addTrack",
  "params": { "kind": "midi", "name": "Drums" },
  "origin": "ai",
  "undoGroup": "g-77"
}
```

Reply: `{ "id": "c-1042", "ok": true, "result": { "trackId": "t3" } }` or `{ "id": "c-1042", "ok": false, "error": "No track t9" }`.

**Event**

```json
{ "rev": 118, "type": "StateChanged", "path": "tracks/t3", "value": { "name": "Drums", "kind": "midi" } }
```

**Starting catalog** is the one in `eval/catalog.mjs` (30+ commands). It moves to `contracts/commands.schema.json` in P2.

# Prototypes

## P0 Model check (built)

P0 is built and running against Gemma 4 E2B in LM Studio; it answers whether a model can drive the command catalog before any DAW code exists.

| Item | Detail |
| --- | --- |
| Location | `eval/` |
| What it does | Sends 20 composer scenarios + 30 short commands to an OpenAI-compatible server, runs the tool calls on a mock DAW, checks each result |
| Run | `node run.mjs --model <id>` or `run-gemma.cmd` |
| Output | `eval/results/<model>_<time>.md` and `.json` |
| Done when | Reports exist for at least two models (Gemma 4 E2B and a Qwen3 model) |
| Gate to P3 | Chosen model reaches 90% valid tool calls and passes most short commands |

The mock DAW in `eval/daw.mjs` doubles as the brain's fake engine in P2, so P2 and P3 can start before P1 is finished.

## P1 Audio host spike (C++ / Tracktion)

P1 proves the riskiest part of the stack: a headless C++ program that runs Tracktion Engine, plays MIDI through an instrument plugin, and takes commands from another process.

**Scope**

| In | Out |
| --- | --- |
| Headless app (no window) with JUCE message loop | Any UI |
| Audio device setup (WASAPI first, ASIO if available) | Recording audio |
| New empty Edit, save and load `.tracktionedit` | Project manager, multiple Edits |
| Commands: `setTempo`, `addTrack`, `loadInstrument` (built-in 4OSC and sampler), `addMidiClip`, `writeNotes`, `setTrackProps`, `transport`, `undo`, `beginGroup`/`endGroup` | Third-party VST3 scanning (P5) |
| `POST /command` and `GET /events` on `127.0.0.1` with a token | gRPC |
| `StateChanged` events from the Edit's ValueTree | Waveform peaks, meters |

**Build**

1. CMake project in `audio-host/` with Tracktion Engine and JUCE as submodules; start from Tracktion's own examples.
2. `EngineHost`: create the engine, open the default audio device.
3. `EditSession`: create an empty Edit, save, load, autosave every 60 s.
4. `HttpServer`: header-only HTTP library on a worker thread; each command is queued to the JUCE message thread and answered when done (2 s timeout).
5. `CommandHandlers`: one function per command, each writing through the Edit's UndoManager inside the current undo group.
6. `EventPublisher`: ValueTree listener that turns changes into `StateChanged` events with a rising `rev`.

**Demo script**

1. Start `audio-host.exe --port 7801 --token dev`.
2. With `curl`, send `setTempo 90`, `addTrack midi Bass`, `loadInstrument 4osc`, `addMidiClip`, `writeNotes` (a 4-bar bassline), `transport play`.
3. Hear the bassline; send `undo` and hear the notes disappear.
4. Watch `GET /events` print each change.

**Done when** the demo works three times in a row with no audio dropouts, and command-to-sound latency is measured.

**Size:** Large. This is the main C++ learning curve; budget the most time here.

## P2 Brain and command layer (Node)

P2 builds the Node brain that every later prototype uses: it accepts commands from a client, validates them against the contracts, groups them for undo, and forwards them to an engine.

**Scope**

| In | Out |
| --- | --- |
| `contracts/` package: catalog JSON Schema + generated TypeScript types | AI (P3) |
| WebSocket gateway for the UI (`ws`), token check | Auth, cloud backend |
| Envelope validation (Zod or the schema validator from P0) | |
| Engine adapter interface with two implementations: `MockEngine` (from `eval/daw.mjs`) and `HttpEngine` (P1 host) | gRPC adapter |
| Undo groups: `beginGroup` / `endGroup` around each user action or AI answer | Selective undo (`revertGroup`) |
| Session mirror: read-only copy of the song rebuilt from events | |

**Modules**

| Module | Responsibility |
| --- | --- |
| `gateway` | WebSocket server, envelope parsing, request/reply matching by `id` |
| `commandRouter` | Validates against the catalog, wraps in undo groups, calls the engine adapter |
| `engine/mock`, `engine/http` | Same interface; chosen by the ENGINE setting (mock or http) |
| `sessionMirror` | Keeps the latest song state from events for queries and the agent |
| `events` | Relays engine events to all connected UIs |

**Demo script**

1. `ENGINE=mock npm run brain` and connect a small CLI client: send the P1 demo commands, see replies and events.
2. Switch to `ENGINE=http` with the P1 host running: same commands, now with sound.

**Done when** the same command script gives the same session state on the mock and the real engine, and one undo removes a whole group.

**Size:** Medium.

## P3 Chat agent

P3 adds the agent loop to the brain: a chat message goes to the model with the catalog as tools, and the tool calls run against the engine inside one undo group.

**Scope**

| In | Out |
| --- | --- |
| `agent` module: system prompt from `eval/prompt.mjs`, tool list from `contracts/`, loop of up to 15 steps | Song plans (P5) |
| `llmClient`: OpenAI-compatible, base URL and model from `.env` (LM Studio now, provider later) | Cloud backend proxy |
| Validate every tool call; send errors back to the model so it can correct itself | Fine-tuning |
| Stream the model's text to the UI as `chat` envelopes | |
| One undo group per answer; a `proposeChanges` card instead of deleting | |
| Session summary injected each turn so the model never guesses ids | |

**Demo script**

1. Brain on the real engine (P1 host), CLI chat client.
2. Type "add a drum track at 90 bpm with a basic beat"; hear the beat.
3. Type "undo"; the whole answer disappears in one step.
4. Run P0's short commands against the real engine instead of the mock.

**Done when** the chosen model passes at least 25 of the 30 short commands on the real engine with 90% valid tool calls.

**Size:** Small to medium, because P0 already contains the loop and the prompt.

## P4 UI shell (Tauri + Angular)

P4 puts a desktop window on top: Tauri starts the two sidecars, and Angular shows the session and the chat, driven only by brain events.

**Scope**

| In | Out |
| --- | --- |
| Tauri v2 app that starts `audio-host` and `brain` as sidecars, passes ports and token | Installers, signing, auto-update |
| Angular shell: transport bar (play, stop, tempo, key), track list, chat panel | Mixer, piano roll editing |
| `BrainSocketService`, `CommandService`, `SessionStore` (signals) from the spec | Plugin windows |
| Read-only Canvas timeline: tracks, clips, notes as small bars, playhead | Drag, resize, zoom gestures |
| Undo / redo buttons and a history list showing user vs AI | Selective undo |

**Screens**

1. Main window: transport bar on top, track list on the left, timeline in the middle, chat panel on the right.
2. Proposal card in the chat for `proposeChanges` and song plans, with Apply and Cancel.

**Demo script**

1. Double-click the app; both sidecars start and the window shows an empty song.
2. Click Play and Stop; add a track from the UI.
3. Ask in chat for a beat; clips appear on the timeline as the agent works.
4. Close the app; both sidecars stop.

**Done when** the demo runs from one launch, the timeline scrolls smoothly with 16 tracks and 64 bars of notes, and killing the brain shows "AI offline" without stopping playback.

**Size:** Medium. P4 can start against `ENGINE=mock` while P1 is still in progress.

## P5 AI composer slice

P5 is the first real product demo: from one sentence, the agent plans a song, sets up tracks with instruments, writes MIDI section by section and gives a starting mix, all editable.

**Scope**

| In | Out |
| --- | --- |
| `proposeSongPlans` card; approved plan becomes markers, tempo, key | Plan previews without changing the session |
| `plugin_catalog`: built-in Tracktion plugins + scanned VST3, with role tags and key parameters | AU on macOS |
| `music_tools` on Tonal.js: chords, bass, drums, melody helpers that check key, range and timing | Audio generation (ACE-Step) |
| Effects and basic mix: `addEffect`, `setPluginParam`, `setTrackProps` | Mix analysis (`getSpectrum`) |
| Revisions from feedback in a new undo group | Selective undo |

**Demo script**

1. "Lo-fi track, 90 bpm, D minor, about 2 minutes."
2. Approve one of the plan cards.
3. Watch tracks, instruments and clips appear section by section; press Play.
4. "Busier drums in the chorus"; only chorus drums change.
5. Undo once; the revision disappears.

**Done when** composer scenarios C1, C3, C4, C5, C7, C9, C12 and C16 pass on the real engine, and a listener (you) rates the result "usable as a starting point".

**Size:** Large; most of the work is in `music_tools` and the plugin catalog, not the model.

# Delivery

## Development environment and tooling

The Windows dev machine already has most of what P0–P4 need; Rust and CMake are the main additions, for Tauri and the C++ host.

| Tool | Needed for | Status on the dev machine |
| --- | --- | --- |
| Node.js 22 + npm | P0, P2, P3, P5, Angular | Installed |
| LM Studio (OpenAI-compatible server) | P0, P3, P5 | Installed, Gemma 4 E2B loaded, CPU only |
| Visual Studio with "Desktop development with C++" | P1, Tauri builds | Visual Studio installed; check the C++ workload |
| CMake + Git (submodules) | P1 | Check |
| Rust toolchain (rustup, MSVC target) | P4 (Tauri builds even with no Rust code) | Check |
| Angular CLI | P4 | Install with npm |
| WebView2 runtime | P4 | Included in Windows 11 |
| A Qwen3 model in LM Studio | P0 comparison, P3 | Download |

**Run everything (from P4)**

```bash
npm run dev        # starts audio-host, brain and the Tauri app
npm run dev:mock   # same, but the brain uses the mock engine (no C++ needed)
npm run eval       # P0 model check against LM Studio
```

**LM Studio settings for the agent**: context length 16k or more, temperature 0.2, GPU offload on if a supported GPU is available (the current setup runs on CPU, which makes every agent step slow).

## Risks, decisions and next actions

The biggest risk is P1's C++ work; doing P2 and P4 against the mock engine keeps the rest moving while P1 is built.

**Decisions in this document**

| Decision | Why | Revisit at |
| --- | --- | --- |
| JSON over local HTTP + Server-Sent Events between brain and audio host, not gRPC | gRPC for C++ on Windows is slow to set up; one client only | After P5 |
| Windows first, macOS after P4 | Main dev machine is Windows | P4 done |
| Mock engine kept as a first-class engine adapter | Lets brain, agent and UI progress without C++ | Never removed: used for tests |
| No fine-tuning in prototypes | Need real usage data first | After P5 |

**Risks**

| Risk | Effect | Mitigation |
| --- | --- | --- |
| Tracktion Engine build and headless setup harder than expected | P1 slips | Start from Tracktion's examples; time-box P1 to two weeks before asking for help on the JUCE forum |
| Small local models too weak for P5 composing | Poor music, slow steps | Move musical decisions into `music_tools`; compare models with P0; switch to a hosted Qwen if needed |
| CPU-only inference makes demos slow | Long waits per answer | Enable GPU offload, use a smaller model for short commands, or a hosted API |
| Canvas timeline performance in WebView2 | Laggy UI | P4 "done when" includes a 16-track, 64-bar scroll test |
| Licensing (GPLv3 Tracktion + AGPLv3 JUCE) | Business model | Fine for private prototypes; decide before any public release |

**Next actions**

- [ ] Read the Gemma 4 E2B report from P0 and run the same eval on a Qwen3 model
- [ ] Check the C++ workload, CMake and Rust on the dev machine
- [ ] Create the repository skeleton from the Repository layout section, with `contracts/` filled from `eval/catalog.mjs`
- [ ] Start P1 (audio host spike) and P2 (brain on the mock engine) in parallel

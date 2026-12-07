# AI-Native DAW

A desktop DAW where an AI agent works the session through the same undoable commands as your clicks. It's built on the open-source Tracktion Engine, with a Node brain and a Tauri + Angular UI.

- System design: `docs/ai-native-daw-spec.md`
- Prototype plan (P0–P5): `docs/ai-native-daw-prototype-design.md`
- Research and composer scenarios: `research/`

## Layout

```
daw/
  contracts/    @daw/contracts  command catalog (commands.json), envelope + event types, validator   [shared]
  brain/        @daw/brain      WebSocket gateway, command router + undo groups, engine adapters      [P2, P3, P5]
  eval/         @daw/eval       P0 model check + the mock DAW the brain uses as its "mock" engine     [P0]
  audio-host/   C++             Tracktion Engine host, CMake, Tracktion as a git submodule            [P1]
  app/          Tauri + Angular desktop app (created in P4)                                            [P4]
  tools/        cross-cutting scripts (sidecar builds, dev runner)
  docs/         specs (Markdown copies of the Claude Docs)
  research/     notes and the 20 composer scenarios
```

How the parts connect:

```
app (Angular) --WebSocket--> brain (Node) --HTTP + SSE--> audio-host (C++, Tracktion)
                                  |
                                  +--OpenAI-compatible HTTP--> LM Studio / Qwen (agent, P3)
```

## Run it locally on Windows (double-click)

1. **LM Studio**: load `google/gemma-4-e2b` (or a Qwen model) and start the server (Developer tab). Context length 16k or more.
2. **`setup.cmd`**: checks Git and Node, runs `npm install` and creates `.env` with `ENGINE=http`. If CMake and Visual Studio C++ are installed, it also downloads Tracktion Engine (with JUCE) for building.
3. **Get the audio host**, either way:
   - **`get-binary.cmd`** (no Visual Studio or CMake needed): downloads the `.exe` that GitHub Actions builds on every push (`.github/workflows/build-audio-host.yml`, release `audio-host-latest`). Needs the GitHub CLI; `push-to-github.cmd` signs it in.
   - **`build.cmd`**: builds it on your PC. Needs CMake and Visual Studio C++; the first build takes 10–20 minutes.
4. **`start.cmd`**: starts the audio host and the brain in minimized windows, then opens a chat in the same window. Type what you want; type `play`, `render`, `undo` or `exit`.
5. Optional, **`smoke.cmd`** (while `start.cmd` runs): builds a short groove, renders it and checks the WAV has sound.

Every script writes to `logs\` (`setup.log`, `build.log`, `audio-host.log`, `brain.log`, `smoke.log`). Songs and renders go to `Documents\AI DAW\Untitled`.

## Run it locally on macOS

Needs Xcode command line tools (`xcode-select --install`), Homebrew `cmake` and `node` (22+), and LM Studio.

```bash
./setup.sh     # checks tools, downloads Tracktion Engine + JUCE, npm install, creates .env
./build.sh     # builds the audio host (first time 10-20 min)
./start.sh     # audio host + brain in the background, chat in the terminal
./smoke.sh     # optional, in a second terminal while start.sh runs
```

Logs go to `logs/`. macOS may ask once whether the terminal can use the microphone (the audio engine opens the default audio device); saying no is fine for playback and rendering.

## Developer commands

Requires Node.js 22+.

```bash
npm install
npm run typecheck
npm run brain                 # brain on the engine named in .env (mock or http)
npm run chat                  # talk to the AI agent
npm run chat -- "add a warm pad playing Dm - Bb - F - C, one chord per bar"
npm run cli                   # scripted demo without the AI
npm run eval -- --model google/gemma-4-e2b    # P0 model check, reports in eval/results/
```

With `ENGINE=mock` everything except sound works without the C++ host.

## Status

| Part | State |
| --- | --- |
| P0 model check | Built; no Gemma results in `eval/results/` yet |
| Contracts | 33 commands, shared types, validator |
| P1 audio host | Working: Tracktion Engine host with HTTP + SSE, 30 commands, built-in synths (4OSC presets), generated drum kit, effects, undo groups, WAV render, MIDI export. Built and smoke-tested on Linux; Windows build via `build.cmd` |
| P2 brain | Gateway, router with undo groups, mock and HTTP engine adapters, CLI |
| P3 agent | Working: LM Studio / OpenAI-compatible tool calling; one chat message = one undo step; `npm run chat` |
| P4 app | Not created; see `app/README.md` |

Not in the audio host yet: spectrum analysis, peak metering, chord sheet export, MP3, recording, external VST3 plugins, reverting an older undo group.

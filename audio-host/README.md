# audio-host (P1)

Headless C++ program that runs Tracktion Engine and executes the DAW commands for the brain over local HTTP.

```
audio-host --port 7801 --token dev --project "<folder>"
```

| Endpoint | What it does |
| --- | --- |
| `GET /health` | `{ ok, rev }` |
| `POST /command` | body `{ id, name, params, undoGroup }` → `{ id, ok, result \| error }` |
| `GET /events?since=<rev>` | Server-Sent Events, one EngineEvent JSON per `data:` line |

Every request needs `Authorization: Bearer <token>`. It listens on 127.0.0.1 only.

## Files

| File | Role |
| --- | --- |
| `src/Main.cpp` | Starts JUCE and Tracktion, the Session and the HTTP server; prints `READY <port>` |
| `src/Session.cpp` | Owns the song (Tracktion Edit) and runs every command on the message thread; built-in plugin catalog and presets; undo groups; render and MIDI export |
| `src/HttpServer.cpp` | cpp-httplib server; hands each command to the message thread and waits |
| `src/DrumKit.h` | Synthesizes a General MIDI drum kit as WAV files on first run, so drums work with no sample library |
| `scripts/smoke.mjs` | End-to-end check against a running host |
| `third_party/httplib.h` | cpp-httplib (MIT) |

Ids: tracks `t…`, clips `c…`, plugin instances `p…` (Tracktion item ids with a prefix). Built-in plugins use the same ids as the P0 mock: `4osc`, `grand-piano`, `strings` (4OSC presets), `drumkit-basic` (Sampler), `eq`, `compressor`, `limiter`, `reverb`, `delay`, `filter`, `chorus`.

## Build

On Windows use `build.cmd` in the repository root (after `setup.cmd`). By hand:

```bash
cmake -S audio-host -B audio-host/build -A x64
cmake --build audio-host/build --config Release --parallel
```

Tracktion Engine is pinned to commit `a0d03c5` (with its JUCE submodule) in `external/tracktion_engine`; `setup.cmd` clones it there. Another checkout can be used with `-DTE_DIR=<path>`.

## If the build fails

- **"Tracktion Engine not found"**: run `setup.cmd` (or clone into `external/tracktion_engine` and `git submodule update --init --recursive` inside it).
- **C++20 errors**: update Visual Studio 2022; Tracktion Engine needs C++20.
- **Licensing**: Tracktion Engine is GPLv3 or commercial and JUCE is AGPLv3 or commercial. Fine for private prototypes; decide before any public release.

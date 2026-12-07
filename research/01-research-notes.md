# AI-native DAW: research notes (2026-12-07)

## Tauri v2 sidecars
- Config: `bundle.externalBin` in `src-tauri/tauri.conf.json`, e.g. `["binaries/audio-host", "binaries/brain"]`.
- Each binary needs a `-<target-triple>` suffix: `audio-host-aarch64-apple-darwin`, `audio-host-x86_64-pc-windows-msvc.exe`.
- Paths resolve relative to `src-tauri/`.
- Launched from JS via `Command.sidecar(...)` (@tauri-apps/plugin-shell) or from Rust; needs shell execute permission in capabilities.
- Known issue: NSIS installer on Windows may not replace a sidecar on same-version reinstall (tauri issue #15134). Always bump version.
- Python sidecar is normally a PyInstaller/Nuitka single exe (example in that issue: ~71 MB).
- Source: https://v2.tauri.app/develop/sidecar

## Tracktion Engine
- GPLv3 / commercial dual license. https://github.com/Tracktion/tracktion_engine
- Does NOT include a JUCE license.
- Core model: `Edit` (song) backed by a `juce::ValueTree`; changes go through `juce::UndoManager` → free undo/redo if every command writes through the ValueTree with the UndoManager.
- `.tracktionedit` = XML file for one Edit; `.tracktion` = binary project file listing edits.
- Helpers: `loadEditFromFile`, `createEmptyEdit`, `EditFileOperations` for saving.
- Custom metadata can be stored in the Edit ValueTree (e.g. AI provenance per clip).
- Syncing the ValueTree to another app is possible but ordering of change events needs care (forum thread on ValueTreeSynchronizer).

## JUCE (needed by Tracktion Engine)
- Since JUCE 8: dual-licensed AGPLv3 + commercial JUCE licence.
- Closed-source distribution → needs a paid JUCE licence (tiers by revenue) AND a Tracktion Engine commercial licence.
- Open-source route → whole app under AGPLv3-compatible terms.

## Models
- MusicGen (Meta AudioCraft): code MIT, weights CC-BY-NC 4.0 → non-commercial only. Sizes 300M / 1.5B / 3.3B; medium needs ~16 GB GPU.
- Demucs (stem separation): MIT licence (verify current repo before shipping).
- Stable Audio Open: Stability AI community licence (verify revenue threshold terms before shipping).
- Rule: keep a model registry with licence field; block non-commercial models in commercial builds.

## Environment notes
- Dev machines: Windows x64 desktop and Apple M4 Mac mini (16 GB). Must build for both target triples.

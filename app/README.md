# app (P4): Tauri v2 + Angular

Not created yet. The desktop app is P4 in `docs/ai-native-daw-prototype-design.md`. The UI design is in the "AI-Native DAW: UI Prototype" canvas.

## Prerequisites (Windows)

- Rust toolchain via rustup, with the MSVC target (Tauri builds need it even with no Rust code)
- Visual Studio C++ build tools (same as for `audio-host`)
- WebView2 runtime (included in Windows 11)
- Node.js 22+

## Creating it (when P4 starts)

From the repository root:

```bash
npm create tauri-app@latest
```

Answer the prompts: project name `app`, frontend language TypeScript, package manager npm, UI template **Angular**.

Then:

1. Add `"app"` to the `workspaces` list in the root `package.json`.
2. Add `"@daw/contracts": "*"` to `app/package.json` so the UI uses the same command and event types as the brain.
3. In `app/src-tauri/tauri.conf.json`, list the sidecars under `bundle.externalBin`: `binaries/audio-host` and `binaries/brain`.
4. Build the services from the spec: `BrainSocketService`, `CommandService`, `SessionStore`.

Until then, the brain can be tried with `npm run cli` from the repository root.

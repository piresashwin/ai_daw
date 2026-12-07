# tools

Scripts that span several parts of the repository go here. Planned:

| Script | Purpose | When |
| --- | --- | --- |
| `build-sidecars` | Build `audio-host.exe` and the bundled `brain.exe`, rename them with the Rust target triple, copy to `app/src-tauri/binaries/` | P4 |
| `dev` | Start audio host, brain and app together (`npm run dev`) | P4 |
| `demo-p1.http` | Command requests for the P1 audio host demo | P1 |

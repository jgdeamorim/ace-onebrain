# Workflow: Build and Test

## Steps
1. `cargo check` in `src-tauri/` — catch Rust errors fast
2. `npx vite build` — verify frontend compiles
3. `npx tauri build` — full production binary
4. Launch with `ONEBRAIN_DEBUG=1` and check bridge on :14200
5. Zero console errors required before commit

## Notes
- Use `npx tauri dev` for development, not this workflow
- Run `cargo check` before any Rust suggestion

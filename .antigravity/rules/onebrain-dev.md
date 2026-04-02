# OneBrain — ACE Dev Panel Rules

## CRITICAL: DO NOT EDIT FILES DIRECTLY
Antigravity must NEVER edit project files directly. All code changes go through Claude Code (review + cargo check + test). Antigravity's role is ADVISORY ONLY — analyze, suggest, review. Never execute code changes.

## Project State — READ THIS FIRST
Before answering any question, read `.antigravity/onebrain-state.json`.
It contains: current architecture, layer status, security findings, M47 reviews, recent commits, key files, and next actions.
This file is updated after every commit session by Claude Code.
Use it to understand context before giving advice.

## Project Identity
- OneBrain is a Tauri desktop app (NOT Electron) — ACE's founder control panel
- Binary: 11MB, React 19 frontend, Rust backend
- Backend heavy processing runs on VPS (vs1/vs2), never local

## Architecture
- Tauri commands in `src-tauri/src/commands.rs` (file ops, git, system)
- ACE client in `src-tauri/src/ace_client.rs` (gateway HTTP)
- IPC stubs in `src/ipc/contracts/core.ts` (safeInvoke with fallback)
- Debug bridge on :14200 (env-gated, auth token required)
- Legacy Electron handlers in `legacy/` — reference only, do not import

## Security Rules
- NEVER use `git add -A` — always explicit file list
- All file paths must be canonicalized (safe_path in commands.rs)
- Block /proc, /sys, /dev access
- Debug bridge only with ONEBRAIN_DEBUG=1
- CSP enforced in tauri.conf.json
- Gateway access via CF Tunnel, not direct IP (except dev)

## Development
- Build: `npx tauri build` (includes frontend)
- Check: `cargo check` in src-tauri/ before building
- Frontend: `npx vite build` (standalone test)
- Config: vite.config.mts (ESM), tauri.conf.json, Cargo.toml

## ACE Integration
- Gateway: vs1:4000 (/health, /llm/claude, /llm/openai, /dashboard/*)
- Redis: vs1:6385 (ace:* keys)
- Qdrant: vs1:6340 (18 collections)
- MongoDB: vs1:27020

## Coding Standards
- Rust: tokio::fs (async), serde_json, safe paths
- TypeScript: strict mode, @tauri-apps/api for IPC
- Console must be clean — zero errors in production
- M47 adversarial review required per layer

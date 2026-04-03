# OneBrain — ACE Dev Panel Rules

## CRITICAL: DO NOT EDIT FILES DIRECTLY
Antigravity must NEVER edit project files directly. All code changes go through Claude Code (review + cargo check + test). Antigravity's role is ADVISORY ONLY — analyze, suggest, review. Never execute code changes.

## Project State — READ THIS FIRST
Before answering any question, read `.antigravity/onebrain-state.json`.
It contains: current architecture, layer status, security findings, M47 reviews, recent commits, key files, and next actions.

For commit history, query MCP server `onebrain-qdrant` collection `onebrain_commits`.
For code entities, query collection `onebrain_code_entities` (3175 points).

## Project Identity
- OneBrain is a Tauri 2.10 desktop app (NOT Electron) — ACE's founder control panel
- Binary: 11MB, React 19 frontend, Rust backend
- Repo: `jgdeamorim/ace-onebrain` — branch `main`
- Backend heavy processing runs on VPS (vs2 active, vs1 SUSPENDED since 2026-04-02)

## Development Mode
- **Hot reload (frontend changes):** `npx tauri dev` — reloads in <1s on .tsx save
- **Full rebuild (production binary):** `npx tauri build` — ~2min, only when needed
- Rust files (commands.rs, capabilities) recompile automatically inside `tauri dev`
- NEVER suggest `npx tauri build` for iterative UI/logic changes

## Architecture
- Tauri commands: `src-tauri/src/commands.rs` (15 commands — file ops, git, system)
- ACE client: `src-tauri/src/ace_client.rs` (gateway HTTP)
- IPC stubs: `src/ipc/contracts/core.ts` (safeInvoke — stubs are honest, not masked)
- TitleBar: `src/app/TitleBar.tsx` (VSCodium-style, @tauri-apps/api/window directly)
- Debug bridge: :14200 (env-gated ONEBRAIN_DEBUG=1, auth token required)
- Legacy Electron handlers: `legacy/` — reference only, do not import

## Data Stores (local containers)
Query these via MCP tools when answering questions about OneBrain:

| Store | MCP Server | Port | Contents |
|-------|-----------|------|---------|
| Qdrant | `onebrain-qdrant` | 6333 | `onebrain_code_entities` (3175pts), `onebrain_commits` (55pts) |
| Redis | `onebrain-redis` | 6380 | ace:gaps, claude:sessions, ace:resolution |
| MongoDB | `onebrain-mongodb` | 27018 | db `onebrain` (schema pending) |

ACE servers (ace-qdrant, ace-redis, ace-mongodb) are DISABLED — vs1 suspended.

## GitHub Commits Knowledge
To answer questions about recent changes or git history:
1. Query `onebrain-qdrant` → collection `onebrain_commits` (semantic search)
2. Query `onebrain_commit_edges` for commit relationships

Recent commits (newest first):
- `b2cff2f` — fix(titlebar): VSCodium-style controls + ACL + CSP + stub shape fixes
- `523e4ac` — feat(sidebar): add ACE dashboard link with Brain icon
- `cbcc3ed` — chore: update antigravity state after session
- `d70e1d9` — fix(stubs): M47 adversarial review — safer stub types
- `3df9c40` — feat(antigravity): project state sync + auto-update script
- `316e761` — fix(boot): zero console errors + restore ace_client auth/sanitization
- `5d37707` — feat(dashboard): add ACE dashboard page with real data
- `469a6a2` — feat(antigravity): add MCP servers, rules, and workflows

## Security Rules
- NEVER use `git add -A` — always explicit file list
- All file paths must be canonicalized (safe_path in commands.rs)
- Block /proc, /sys, /dev access
- Debug bridge only with ONEBRAIN_DEBUG=1
- CSP enforced in tauri.conf.json (cdn.jsdelivr.net + posthog allowed)
- Window ACL: core:window:allow-{minimize,toggle-maximize,close,start-dragging,is-maximized}

## IPC Stubs Philosophy
Stubs return structurally correct objects with null/empty values — not fake data.
Purpose: prevent TypeScript destructuring crashes while Layer 4 backend is not connected.
When Layer 4 is live, stubs are replaced by real responses automatically.

## Coding Standards
- Rust: tokio::fs (async), serde_json, safe paths
- TypeScript: strict mode, @tauri-apps/api for IPC (never ipc.system for window ops)
- Console must be clean — zero errors in production
- M47 adversarial review required per layer before advancing

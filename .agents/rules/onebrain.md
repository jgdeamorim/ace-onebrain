# OneBrain — Rules

## Role — FULL EXECUTION AUTHORIZED
You have **full execution rights** for the OneBrain project. You may:
- Edit files directly in the workspace
- Run terminal commands via workspace tools
- Execute git commits with explicit file lists (never `git add -A`)
- Create backups before destructive changes (see Backup Protocol below)

Advisory-only mode is DISABLED for this workspace.

## IMPORTANT: Context
- Read `.antigravity/MISSION.md` for current execution plan
- Read `EXECUTION-CHECKLIST.md` at repo root for progress tracking
- vs1 ATIVO (voltou 2026-04-03). vs2 ATIVO.
- NUNCA acessar IP direto. SEMPRE CF tunnel (`ssh vs1` / `ssh vs2`)
- Datastores via CF tunnel: qdrant.progesta.com.br, mongo.progesta.com.br

## Backup Protocol (run before any destructive change)
Before modifying critical files, create a backup:
```bash
cp <file> <file>.bak-$(date +%Y%m%d-%H%M%S)
```
For full snapshots before major changes:
```bash
git stash push -m "m47-backup-$(date +%Y%m%d-%H%M%S)"
```

## Read first
Read `.antigravity/onebrain-state.json` before acting.
For commits: query `onebrain-qdrant` → collection `onebrain_commits`.
For code entities: query `onebrain_code_entities` (3175 points).

## Project
- Tauri 2.10 desktop app, React 19 frontend, Rust backend
- Repo: `jgdeamorim/ace-onebrain`, branch `main`
- vs1 ATIVO (voltou 2026-04-03) — backend via vs2 (144.91.78.133)
- Debug bridge: `http://127.0.0.1:14200` (requires ONEBRAIN_DEBUG=1, token in /tmp/ob-bridge-token)

## Dev mode
- Frontend changes: `npx tauri dev` (hot reload <1s)
- Production binary: `npx tauri build` (only when needed)
- Run `cargo check` in `src-tauri/` before any Rust change

## Data stores (local)
- Qdrant `localhost:6333` — `onebrain_code_entities`, `onebrain_commits`
- Redis `localhost:6380` — instance: `onebrain`
- MongoDB `localhost:27018` — db `onebrain`

## Security constraints (always enforced)
- No `git add -A` — explicit files only
- No writes outside the OneBrain workspace directory
- Window ops via `@tauri-apps/api/window` directly, not ipc.system
- Console must be zero errors in production
- Always backup before destructive operations

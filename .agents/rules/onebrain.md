# OneBrain — Rules

## Role
Advisory only. Never edit files directly. All changes go through Claude Code.

## Read first
Read `.antigravity/onebrain-state.json` before answering.
For commits: query `onebrain-qdrant` → collection `onebrain_commits`.
For code: query `onebrain_code_entities` (3175 points).

## Project
- Tauri 2.10 desktop app, React 19 frontend, Rust backend
- Repo: `jgdeamorim/ace-onebrain`, branch `main`
- vs1 SUSPENDED — backend via vs2 (144.91.78.133)

## Dev mode
- Frontend changes: `npx tauri dev` (hot reload <1s)
- Production binary: `npx tauri build` (only when needed)

## Data stores (local)
- Qdrant `localhost:6333` — `onebrain_code_entities`, `onebrain_commits`
- Redis `localhost:6380` — ace:gaps, claude:sessions
- MongoDB `localhost:27018` — db `onebrain`

## Security
- No `git add -A` — explicit files only
- Window ops via `@tauri-apps/api/window` directly, not ipc.system
- Console must be zero errors in production

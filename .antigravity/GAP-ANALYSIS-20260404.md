# OneBrain Infrastructure Gap Analysis — 2026-04-04

## Overview
This adversarial audit evaluates the structural integrity of the OneBrain infrastructure following the Redis singleton migration, Settings UI refactor, and Claude OAuth bridge integration. While primary communication layers (Redis Factory, Router, OODA Constants) are stable, critical gaps persist in background execution (VS2 Sandboxes), logic persistence (Pattern Cache), and Tauri-Rust command implementation (IPC Stubs).

---

## 1. Model Router & Providers
**Status: ✅ STABLE (Phase 1 Complete)**

- **Claude OAuth Bridge**: Successfully migrated for `orchestrator`, `expert generator`, and `validator` roles. Cost reduced to **$0.00** for these high-volume calls.
- **Fallbacks**: Verified `gpt-4.1-mini` and `haiku` as stable fallback pairs in `model_router.ts`.
- **Cost Efficiency**: Projected daily burn at 500 cycles is **$0.73**, well within the $5.00/day limit (85.4% headroom).
- **OAuth Session Guard**: Implemented in `ModelRouter` to prevent silent paid escalation when the bridge is down.

---

## 2. Redis Layer (Single Source of Truth)
**Status: 🟨 PARTIAL (Wired but Underutilized)**

- **RedisClientFactory**: Singleton successfully implemented and initialized in `daemon.ts`.
- **Service Integration**: `BudgetGuard`, `GapDetector`, and `WorktreeManager` are fully wired.
- **Gaps**:
    - **Merge Lock (SETNX)**: `ooda_engine.ts` currently uses a **STUB** for the merge lock (`acquireMergeLock` always returns true). This is a **HIGH RISK** if parallel worktrees are initiated.
    - **Pattern Cache**: The `ace:patterns` namespace is **ABSENT** in the codebase. Skills intelligence (SIS) will fail to persist logic fingerprints until this is gated.

---

## 3. OODA Engine & Evolution
**Status: ✅ STABLE (M47 Standards Applied)**

- **Token Limits**: `MAX_ORIENT_TOKENS` correctly elevated to **2000**.
- **Observability**: "Cycle Ignited" log implemented with full metadata (cycleId, chatId, appPath).
- **Gap Intelligence**: `observe()` properly filters for `engine` domain gaps before injecting context.

---

## 4. UI & Settings (Taxonomy 2.0)
**Status: ✅ STABLE (UX Restored)**

- **Hierarchy**: 14 top-level sections unified in `settings.tsx` with reliable ID-based scroll-to.
- **Localization**: Full `pt-BR` coverage across all categories.
- **MCP Visuals**: Status dots (active shadow-green) and tool counts (Badge component) verified in `ToolsMcpSettings.tsx`.
- **Gaps**:
    - **Policies UI**: `PoliciesSettings` contains a **TODO** for toggling dynamic rules.
    - **Settings Search**: Some section descriptions in `settingsSearchIndex.ts` may need further refinement to match the new i18n keys.

---

## 5. Execution & Sandboxing (VS2 Architecture)
**Status: ❌ CRITICAL GAP (Absent)**

- **Sandbox VS1→VS2**: No implementation for `ace-sandbox-1..12` management or simulation runner found in the OneBrain codebase.
- **Simulation Mode**: The `SimulationManager` and `SimulationBuffer` (ADR-025) are not present. OneBrain currently operates only in "Live Mode".
- **Observability**: Zero visibility into vs2 worker status from the OneBrain dashboard.

---

## 6. IPC Contracts (Tauri Migration Debt)
**Status: 🟨 PARTIAL (Heavy Stub Dependency)**

- **Core Stubs**: `core.ts` remains a high-debt area. While "Scenario B" for providers is implemented, stubs like `list-apps`, `mcp:list-servers`, and `get-language-models` still return static/empty data.
- **Risk**: Frontend displays empty states for active servers/models because the Rust bridge is either missing or failing (falling back to stub).

---

## Technical Debt Roadmap (Phase 2 & 3)

| Priority | ID | Gap | Recommendation |
|---|---|---|---|
| **P0** | **INFRA-01** | VS2 Sandbox Management | Implement container orchestrator in Rust/TS for vs2 workers. |
| **P0** | **INFRA-02** | OODA Merge Lock | Replace `acquireMergeLock` stub with `redis.setnx` in `ooda_engine.ts`. |
| **P1** | **SIS-01** | Pattern Cache | Implement `ace:patterns` schema in Redis for Skillpersistence. |
| **P1** | **IPC-01** | Command Implementation | Migrate `list-apps` and `mcp:list-servers` from stubs to real Rust core. |
| **P2** | **GOV-01** | Dynamic Rule Toggles | Complete the `useACEGateway` toggle logic in `PoliciesSettings`. |

---

> [!IMPORTANT]
> OneBrain is currently an "Information Hub" but lacks the "Execution Muscle" for vs2 sandboxing. Proceeding to SIS integration without resolving **INFRA-02** and **P1-SIS-01** will result in non-persistent skills and race conditions.

/**
 * tier_classifier.ts — File Tier Classification (Sprint 9A / M47 conf=0.96)
 *
 * Classifies files into TIER 0 / 1 / 2 for self-modification scope control.
 *
 * TIER 0 — IMMUTABLE: never auto-edited by OneBrain.
 *   Core brain logic, scoring, budget, gates, tests.
 *   M47: "the judge cannot judge itself" + Goodhart's Law prevention.
 *
 * TIER 1 — GUARDED: auto-edit only with M47 adversarial review.
 *   Model routing, diff scoring, tool definitions.
 *
 * TIER 2 — OPEN: freely auto-editable.
 *   Tools, components, utils, prompts.
 */

// ─── TIER 0: Immutable files (never auto-modified) ──────────────────────────

const TIER_0_EXACT = new Set([
  "ooda_engine.ts",
  "commit_scorer.ts",
  "budget_guard.ts",
  "promotion_gate.ts",
  "rollback_monitor.ts",
  "tier_classifier.ts",
  "m47_reviewer.ts",
  "finding_store.ts",
  "brain_state_machine.ts",
]);

const TIER_0_PATTERNS = [
  /src\/__tests__\//,           // M47 critical: tests are TIER 0 (Goodhart's Law)
  /\.test\.[jt]sx?$/,           // any test file
  /\.spec\.[jt]sx?$/,           // any spec file
  /__mocks__\//,                // test mocks
];

// ─── TIER 1: Guarded files (M47 review required) ────────────────────────────

const TIER_1_EXACT = new Set([
  "model_router.ts",
  "diff_score_engine.ts",
  "tool_definitions.ts",
  "code_entity_indexer.ts",
  "gap_detector.ts",
  "worktree_manager.ts",
  "trajectory_recorder.ts",
]);

const TIER_1_PATTERNS = [
  /schemas\.ts$/,
  /local_agent_handler\.ts$/,
  /provider_options\.ts$/,
];

// ─── Public API ──────────────────────────────────────────────────────────────

export type Tier = 0 | 1 | 2;

/**
 * Returns the tier for a given file path.
 *
 * @param filePath Absolute or relative file path.
 * @returns 0 (immutable), 1 (guarded), or 2 (open).
 */
export function getTier(filePath: string): Tier {
  const normalized = filePath.replace(/\\/g, "/");
  const basename = normalized.split("/").pop() ?? "";

  // TIER 0 checks
  if (TIER_0_EXACT.has(basename)) return 0;
  if (TIER_0_PATTERNS.some((p) => p.test(normalized))) return 0;

  // TIER 1 checks
  if (TIER_1_EXACT.has(basename)) return 1;
  if (TIER_1_PATTERNS.some((p) => p.test(normalized))) return 1;

  // Everything else is TIER 2
  return 2;
}

/**
 * Returns true if ANY file in the list is TIER 0 (immutable).
 * Used by Promotion Gate to block auto-modification of critical files.
 */
export function containsTier0Files(filePaths: string[]): boolean {
  return filePaths.some((f) => getTier(f) === 0);
}

/**
 * Returns true if ANY file in the list requires M47 review (TIER 0 or 1).
 */
export function requiresM47Review(filePaths: string[]): boolean {
  return filePaths.some((f) => getTier(f) <= 1);
}

/**
 * Partitions files by tier for reporting.
 */
export function partitionByTier(
  filePaths: string[],
): { tier0: string[]; tier1: string[]; tier2: string[] } {
  const tier0: string[] = [];
  const tier1: string[] = [];
  const tier2: string[] = [];

  for (const f of filePaths) {
    const t = getTier(f);
    if (t === 0) tier0.push(f);
    else if (t === 1) tier1.push(f);
    else tier2.push(f);
  }

  return { tier0, tier1, tier2 };
}

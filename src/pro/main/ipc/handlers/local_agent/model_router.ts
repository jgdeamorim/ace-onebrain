/**
 * ModelRouter — ADR-006 OODA Multi-Model Orchestration (M47 conf=0.91 revision)
 *
 * Three-tier model selection based on task complexity:
 *   NORMAL  — high volume, ultra-low cost (80% of cycles, ~$0.19/day for 400 cycles)
 *   MEDIUM  — balanced reasoning+code (15% of cycles, ~$0.86/day for 75 cycles)
 *   EXPERT  — premium quality (5% of cycles, ~$1.26/day for 25 cycles)
 *
 * Provider strategy (scalable to 50+ projects):
 *   claude-oauth (:3099)  → orchestrator ALL tiers (ZERO per-token cost via CLI bridge)
 *   Anthropic API         → Haiku (validator EXPERT), Sonnet/Opus (EXPERT generation)
 *   OpenAI API            → gpt-4.1-nano (NORMAL gen/val), o4-mini (MEDIUM gen),
 *                           gpt-4.1-mini (MEDIUM val/fallbacks), embeddings (indexer)
 *   M47/Gemini            → ONLY adversarial PR review (1 call/PR, not per-cycle)
 *
 * M47 findings addressed (conf=0.91, 2026-04-01):
 *   - OAuth orchestrator FREE at ALL tiers (was: paid Sonnet in MEDIUM/EXPERT)
 *   - NORMAL generator: gpt-4.1-nano $0.10 (was: gpt-4o-mini $0.15 — 33% saving)
 *   - MEDIUM generator: o4-mini reasoning+code (was: gpt-4.1 — better quality)
 *   - EXPERT validator: haiku-4.5 not o3 (o3 = $8 output, overkill for validation)
 *   - codex-mini REMOVED from all fallback chains (10-15x spike risk)
 *   - Indexer: text-embedding-3-small not LLM (50-100x cheaper, bypasses BudgetGuard)
 *
 * Circuit breaker: tiered backoff 5min → 15min → 60min per role.
 */

import log from "electron-log";
import { LargeLanguageModel } from "@/lib/schemas";

// ─── Public types ────────────────────────────────────────────────────────────

export type ModelRole =
  | "orchestrator"
  | "generator"
  | "validator"
  | "indexer"
  | "adversarial";

export type ModelTier = "normal" | "medium" | "expert";

/**
 * When the orchestrator circuit is open and the fallback takes over,
 * callers should prepend this note so the model understands its constraints.
 */
export const ORCHESTRATOR_FALLBACK_SYSTEM_NOTE =
  "[FALLBACK MODE] You are acting as an architectural orchestrator. " +
  "Be conservative in your decisions. Prefer minimal changes. " +
  "Reject any proposed changes that remove existing functionality without explicit user request.";

// ─── Model catalog (M47 optimized, 2026-04-01) ──────────────────────────────

/**
 * Pricing reference (per 1M tokens, input/output):
 *   gpt-4.1-nano:         $0.10 / $0.40   — NORMAL gen/val (JSON schema required)
 *   gpt-4.1-mini:         $0.40 / $1.60   — fallbacks (code-tuned budget)
 *   o4-mini:              $1.10 / $4.40   — MEDIUM gen (reasoning+code)
 *                                           WARNING: reasoning tokens billed as output
 *                                           but invisible in response.text → BudgetGuard
 *                                           must read completion_tokens_details.reasoning_tokens
 *   gpt-4.1:              $2.00 / $8.00   — EXPERT generation fallback
 *   text-embedding-3-small: $0.02/M       — indexer (embeddings, bypasses BudgetGuard)
 *   claude-haiku-3:       $0.25 / $1.25   — NORMAL val fallback (batch: $0.125/$0.625)
 *   claude-haiku-3.5:     $0.80 / $4.00   — MEDIUM val fallback
 *   claude-haiku-4.5:     $1.00 / $5.00   — EXPERT validator primary
 *   claude-sonnet-4.6:    $3.00 / $15.00  — EXPERT generator primary
 *   claude-oauth (bridge) $0.00           — orchestrator ALL tiers (CLI bridge :3099)
 *
 * Daily cost at 500 cycles (80/15/5 split):
 *   NORMAL: $0.19 | MEDIUM: $0.86 | EXPERT: $1.26 | TOTAL: $2.31
 *   Budget headroom: $2.69 (53.8% below $5/day limit)
 */

// ─── Tier definitions ────────────────────────────────────────────────────────

interface TierModelMap {
  primary: LargeLanguageModel;
  fallback: LargeLanguageModel;
}

/**
 * NORMAL tier — high volume, ultra-low cost.
 * 400 cycles/day. Target: < $0.001 per call.
 *
 * Orchestrator uses claude-oauth (FREE via CLI bridge at 172.18.0.1:3099).
 * When provider === "claude-oauth", callers MUST route through the OAuth bridge,
 * not the Anthropic API. See isOAuthModel() helper below.
 */
const NORMAL_TIER: Record<ModelRole, TierModelMap> = {
  orchestrator: {
    // FREE via OAuth CLI bridge — $0 per call regardless of token count
    primary: { name: "claude-sonnet-4-6", provider: "claude-oauth" },
    // Fallback: if OAuth bridge is down, use cheap OpenAI (NOT paid Sonnet)
    fallback: { name: "gpt-4.1-mini", provider: "openai" },
  },
  generator: {
    // gpt-4.1-nano: cheapest OpenAI ($0.10/$0.40 per 1M) — MUST use JSON schema
    // response_format={type:'json_schema',strict:true} or hallucination rate ~15-20%
    primary: { name: "gpt-4.1-nano", provider: "openai" },
    fallback: { name: "gpt-4.1-mini", provider: "openai" },
  },
  validator: {
    // nano sufficient for structural/syntax validation
    primary: { name: "gpt-4.1-nano", provider: "openai" },
    // claude-haiku-3 batch for cost-sensitive validation ($0.125/$0.625 per 1M batch)
    fallback: { name: "claude-haiku-3", provider: "anthropic" },
  },
  indexer: {
    // text-embedding-3-small: $0.02/M — embeddings only, bypasses BudgetGuard
    // Use isEmbeddingModel() to detect and route to embeddings API (not chat/completions)
    primary: { name: "text-embedding-3-small", provider: "openai" },
    fallback: { name: "gpt-4.1-nano", provider: "openai" },
  },
  adversarial: {
    // M47 adversarial is NEVER called per-cycle (50+ projects = free tier exhausted)
    // This slot is for lightweight local validation only when M47 is unavailable
    primary: { name: "gpt-4.1-nano", provider: "openai" },
    fallback: { name: "gpt-4.1-mini", provider: "openai" },
  },
};

/**
 * MEDIUM tier — balanced reasoning + code.
 * 75 cycles/day. Target: < $0.012 per call.
 *
 * o4-mini CRITICAL NOTE: reasoning tokens are billed as output but NOT visible in
 * response.text. BudgetGuard MUST read completion_tokens_details.reasoning_tokens
 * from the API response to get accurate cost. Week-1 cost cap: $1.50/day for MEDIUM.
 */
const MEDIUM_TIER: Record<ModelRole, TierModelMap> = {
  orchestrator: {
    // FREE via OAuth CLI bridge — same as NORMAL (scalability advantage)
    primary: { name: "claude-sonnet-4-6", provider: "claude-oauth" },
    fallback: { name: "gpt-4.1-mini", provider: "openai" },
  },
  generator: {
    // o4-mini: reasoning+code (36% cheaper than codex-mini, better than gpt-4.1 for code)
    primary: { name: "o4-mini", provider: "openai" },
    // gpt-4.1-mini fallback (NOT o3/codex-mini — spike risk)
    fallback: { name: "gpt-4.1-mini", provider: "openai" },
  },
  validator: {
    // gpt-4.1-mini sufficient for MEDIUM validation ($0.40/$1.60 per 1M)
    primary: { name: "gpt-4.1-mini", provider: "openai" },
    // claude-haiku-3.5 for semantic validation ($0.80/$4.00 per 1M)
    fallback: { name: "claude-haiku-3-5", provider: "anthropic" },
  },
  indexer: {
    // Same embedding strategy across all tiers
    primary: { name: "text-embedding-3-small", provider: "openai" },
    fallback: { name: "gpt-4.1-nano", provider: "openai" },
  },
  adversarial: {
    // Local adversarial at MEDIUM uses mini for speed
    primary: { name: "gpt-4.1-mini", provider: "openai" },
    fallback: { name: "claude-haiku-3-5", provider: "anthropic" },
  },
};

/**
 * EXPERT tier — premium quality, complex architectural tasks.
 * 25 cycles/day. Target: < $0.06 per call.
 *
 * Cache optimization: apply cache_control:{type:'ephemeral'} to EXPERT system prompts
 * (static, repeated 25x/day). Cache read = $0.30/M vs input = $3.00/M → ~$0.126/day saving.
 * If Sonnet returns confidence < 0.70, ONLY that single call escalates to Opus.
 */
const EXPERT_TIER: Record<ModelRole, TierModelMap> = {
  orchestrator: {
    // FREE via OAuth CLI bridge — same bridge, no extra cost vs MEDIUM
    primary: { name: "claude-sonnet-4-6", provider: "claude-oauth" },
    // LAST RESORT: paid Sonnet only if OAuth bridge is completely down
    fallback: { name: "claude-sonnet-4-6", provider: "anthropic" },
  },
  generator: {
    // Sonnet 4.6: best quality per $ for complex code generation
    primary: { name: "claude-sonnet-4-6", provider: "anthropic" },
    // gpt-4.1 as fallback (not o3 — $8 output overkill for generation)
    fallback: { name: "gpt-4.1", provider: "openai" },
  },
  validator: {
    // haiku-4.5: cheaper than Sonnet for validation ($1/$5 vs $3/$15 per 1M)
    primary: { name: "claude-haiku-4-5", provider: "anthropic" },
    // gpt-4.1-mini fallback (NOT o3/codex-mini — spike risk)
    fallback: { name: "gpt-4.1-mini", provider: "openai" },
  },
  indexer: {
    // Same embedding strategy across all tiers
    primary: { name: "text-embedding-3-small", provider: "openai" },
    fallback: { name: "gpt-4.1-nano", provider: "openai" },
  },
  adversarial: {
    // At EXPERT, local adversarial uses Sonnet (M47 full review also runs via PR gate)
    primary: { name: "claude-sonnet-4-6", provider: "anthropic" },
    fallback: { name: "gpt-4.1", provider: "openai" },
  },
};

/** Tier registry. */
const TIERS: Record<ModelTier, Record<ModelRole, TierModelMap>> = {
  normal: NORMAL_TIER,
  medium: MEDIUM_TIER,
  expert: EXPERT_TIER,
};

/**
 * Default tier per role (when no explicit tier is specified).
 * Optimized for cost at scale (50+ projects).
 */
const DEFAULT_TIER_PER_ROLE: Record<ModelRole, ModelTier> = {
  orchestrator: "medium",   // OAuth bridge makes this free regardless of tier
  generator: "normal",      // nano for routine tasks; caller upgrades explicitly
  validator: "normal",      // nano for structural validation
  indexer: "normal",        // embeddings are always normal (no tier difference)
  adversarial: "normal",    // local adversarial; M47 only at PR gate
};

// ─── Model type helpers ───────────────────────────────────────────────────────

/**
 * Returns true if the model should be routed through the Claude OAuth CLI bridge
 * (172.18.0.1:3099) rather than the Anthropic API.
 *
 * OAuth bridge = FREE (uses Claude.ai session). Callers must NOT send provider API key.
 */
export function isOAuthModel(model: LargeLanguageModel): boolean {
  return model.provider === "claude-oauth";
}

/**
 * Returns true if the model is an embedding model (not a chat/completion model).
 *
 * Embedding models use a different API endpoint (embeddings, not chat completions).
 * They also bypass BudgetGuard — 50-100x cheaper than generation, not worth tracking.
 */
export function isEmbeddingModel(model: LargeLanguageModel): boolean {
  return model.name.includes("embedding");
}

// ─── Backward compatibility: PRIMARY/FALLBACK flat maps ──────────────────────

/** Primary model per role (uses default tier). */
const PRIMARY_MODEL: Record<ModelRole, LargeLanguageModel> = Object.fromEntries(
  (Object.keys(DEFAULT_TIER_PER_ROLE) as ModelRole[]).map((role) => [
    role,
    TIERS[DEFAULT_TIER_PER_ROLE[role]][role].primary,
  ]),
) as Record<ModelRole, LargeLanguageModel>;

/** Fallback model per role (uses default tier). */
const FALLBACK_MODEL: Record<ModelRole, LargeLanguageModel> = Object.fromEntries(
  (Object.keys(DEFAULT_TIER_PER_ROLE) as ModelRole[]).map((role) => [
    role,
    TIERS[DEFAULT_TIER_PER_ROLE[role]][role].fallback,
  ]),
) as Record<ModelRole, LargeLanguageModel>;

// ─── Circuit breaker types ───────────────────────────────────────────────────

interface CircuitBreakerState {
  role: ModelRole;
  errorCount: number;
  lastErrorAt: number;
  openUntil: number;
  tripCount: number;
}

// ─── Constants ───────────────────────────────────────────────────────────────

const ERROR_THRESHOLD = 3;
const ERROR_WINDOW_MS = 60_000;

const TRIP_DURATIONS_MS: number[] = [
  5 * 60_000,   // trip 1 → 5 min
  15 * 60_000,  // trip 2 → 15 min
  60 * 60_000,  // trip 3+ → 60 min
];

// ─── Helpers ─────────────────────────────────────────────────────────────────

function neutralBreaker(role: ModelRole): CircuitBreakerState {
  return { role, errorCount: 0, lastErrorAt: 0, openUntil: 0, tripCount: 0 };
}

function tripDurationMs(tripCount: number): number {
  const idx = Math.min(tripCount - 1, TRIP_DURATIONS_MS.length - 1);
  return TRIP_DURATIONS_MS[idx];
}

// ─── ModelRouter ─────────────────────────────────────────────────────────────

export class ModelRouter {
  private readonly circuitBreakers: Map<ModelRole, CircuitBreakerState>;

  /**
   * OAuth session validity state (M47 CRITICAL fix).
   *
   * Set by oauth_session_checker.ts background pinger (every 5 min).
   * Default: false — conservative. First probe (10s after start) sets it true if bridge is up.
   *
   * When false AND the primary model uses provider="claude-oauth":
   *   getModelForRoleAndTier() returns the FALLBACK (gpt-4.1-mini) instead.
   *   This prevents silent escalation to paid claude-sonnet-4.6 ($3/day).
   */
  private _oauthSessionValid = false;

  constructor() {
    const roles: ModelRole[] = ["orchestrator", "generator", "validator", "indexer", "adversarial"];
    this.circuitBreakers = new Map(roles.map((r) => [r, neutralBreaker(r)]));
  }

  // ── Model selection ────────────────────────────────────────────────────────

  /**
   * Returns the model for a role using default tier.
   * Falls back when circuit breaker is open.
   */
  getModelForRole(role: ModelRole): LargeLanguageModel {
    return this.getModelForRoleAndTier(role, DEFAULT_TIER_PER_ROLE[role]);
  }

  /**
   * Returns the model for a role at a specific tier.
   * Falls back to the tier's fallback model when circuit is open OR when the
   * primary is an OAuth model and the OAuth session is not currently valid.
   *
   * Special cases:
   *   - isOAuthModel(result) → caller must use CLI bridge, not Anthropic API
   *   - isEmbeddingModel(result) → caller must use embeddings endpoint, not chat
   */
  getModelForRoleAndTier(role: ModelRole, tier: ModelTier): LargeLanguageModel {
    this.cleanExpiredBreakers();

    const tierMap = TIERS[tier][role];

    if (this.isOpen(role)) {
      log.info(
        `[ModelRouter] Circuit OPEN for role="${role}" tier="${tier}" — ` +
          `using fallback "${tierMap.fallback.name}"`,
      );
      return tierMap.fallback;
    }

    // M47 CRITICAL: if primary is OAuth and session is invalid → use fallback.
    // Prevents silent escalation to paid claude-sonnet-4.6 ($3/day).
    if (isOAuthModel(tierMap.primary) && !this._oauthSessionValid) {
      log.warn(
        `[ModelRouter] OAuth session invalid for role="${role}" tier="${tier}" — ` +
          `using fallback "${tierMap.fallback.name}" (NOT paid Sonnet)`,
      );
      return tierMap.fallback;
    }

    return tierMap.primary;
  }

  // ── Circuit breaker ────────────────────────────────────────────────────────

  recordError(role: ModelRole): void {
    this.cleanExpiredBreakers();
    const state = this.getOrCreateBreaker(role);
    const now = Date.now();

    if (state.lastErrorAt > 0 && now - state.lastErrorAt > ERROR_WINDOW_MS) {
      state.errorCount = 0;
    }

    state.errorCount += 1;
    state.lastErrorAt = now;

    if (state.errorCount >= ERROR_THRESHOLD && !this.isOpen(role)) {
      state.tripCount += 1;
      const duration = tripDurationMs(state.tripCount);
      state.openUntil = now + duration;

      log.warn(
        `[ModelRouter] Circuit OPENED for role="${role}" ` +
          `(tripCount=${state.tripCount}, duration=${duration / 60_000}min)`,
      );
    }
  }

  recordSuccess(role: ModelRole): void {
    const state = this.getOrCreateBreaker(role);
    const wasOpen = this.isOpen(role);

    state.errorCount = 0;
    state.lastErrorAt = 0;

    if (wasOpen) {
      state.openUntil = 0;
      log.info(`[ModelRouter] Circuit CLOSED for role="${role}" after success`);
    }
  }

  isOpen(role: ModelRole): boolean {
    const state = this.circuitBreakers.get(role);
    if (!state) return false;
    if (state.openUntil === 0) return false;
    return Date.now() < state.openUntil;
  }

  getCircuitBreakerStatus(): Record<
    ModelRole,
    { isOpen: boolean; openUntil: number; tripCount: number }
  > {
    const roles: ModelRole[] = ["orchestrator", "generator", "validator", "indexer", "adversarial"];
    return Object.fromEntries(
      roles.map((role) => {
        const state = this.getOrCreateBreaker(role);
        return [
          role,
          { isOpen: this.isOpen(role), openUntil: state.openUntil, tripCount: state.tripCount },
        ];
      }),
    ) as Record<ModelRole, { isOpen: boolean; openUntil: number; tripCount: number }>;
  }

  // ── OAuth session state (M47) ──────────────────────────────────────────────

  /**
   * Update OAuth session validity. Called by oauth_session_checker.ts pinger.
   * When set to false, all OAuth-primary roles fall back to non-OAuth alternatives.
   */
  setOAuthSessionValid(valid: boolean): void {
    this._oauthSessionValid = valid;
  }

  /** Returns current OAuth session validity state. */
  isOAuthSessionValid(): boolean {
    return this._oauthSessionValid;
  }

  // ── Tier utilities ─────────────────────────────────────────────────────────

  /** Returns the default tier for a role. */
  getDefaultTier(role: ModelRole): ModelTier {
    return DEFAULT_TIER_PER_ROLE[role];
  }

  /** Returns all models for a specific tier. */
  getTierModels(tier: ModelTier): Record<ModelRole, TierModelMap> {
    return TIERS[tier];
  }

  // ── Private ────────────────────────────────────────────────────────────────

  private cleanExpiredBreakers(): void {
    const now = Date.now();
    for (const state of this.circuitBreakers.values()) {
      if (
        !this.isOpen(state.role) &&
        state.errorCount > 0 &&
        state.lastErrorAt > 0 &&
        now - state.lastErrorAt > ERROR_WINDOW_MS
      ) {
        state.errorCount = 0;
        state.lastErrorAt = 0;
      }
    }
  }

  private getOrCreateBreaker(role: ModelRole): CircuitBreakerState {
    let state = this.circuitBreakers.get(role);
    if (!state) {
      state = neutralBreaker(role);
      this.circuitBreakers.set(role, state);
    }
    return state;
  }
}

// ─── Singleton ───────────────────────────────────────────────────────────────

export const modelRouter = new ModelRouter();

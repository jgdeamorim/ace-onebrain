/**
 * ModelRouter — ADR-006 OODA Multi-Model Orchestration (Sprint 10 revision)
 *
 * Three-tier model selection based on task complexity:
 *   NORMAL  — cheap, high volume (summaries, intent extraction, gap detection)
 *   MEDIUM  — balanced (code generation, planning)
 *   EXPERT  — premium (architecture decisions, complex fixes)
 *
 * Provider strategy (scalable to 50+ projects):
 *   Claude OAuth (:3099)  → orchestrator (ZERO per-token cost)
 *   Anthropic API         → Haiku (cheap validation), Sonnet/Opus (expert tasks)
 *   OpenAI API            → GPT-4.1/o4-mini (generation), embeddings
 *   M47/Gemini            → ONLY adversarial PR review (triggered, not per-cycle)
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

// ─── Model catalog (updated mid-2026 pricing) ───────────────────────────────

/**
 * Model catalog organized by tier and role.
 *
 * Pricing reference (per 1M tokens, input/output):
 *   GPT-4o-mini:     $0.15 / $0.60   — cheapest OpenAI
 *   GPT-4.1-mini:    $0.40 / $1.60   — code-tuned budget
 *   o4-mini:         $1.10 / $4.40   — reasoning + code
 *   GPT-4.1:         $2.00 / $8.00   — production code-focused
 *   GPT-4o:          $2.50 / $10.00  — general purpose
 *   Claude Haiku:    $1.00 / $5.00   — lightweight Anthropic
 *   Claude Sonnet:   $3.00 / $15.00  — balanced Anthropic
 *   Claude Opus:     $5.00 / $25.00  — premium Anthropic
 */

// ─── Tier definitions ────────────────────────────────────────────────────────

interface TierModelMap {
  primary: LargeLanguageModel;
  fallback: LargeLanguageModel;
}

/**
 * NORMAL tier — high volume, low cost.
 * Used for: intent extraction, summaries, gap detection, embeddings, basic validation.
 * Target: < $0.002 per call.
 */
const NORMAL_TIER: Record<ModelRole, TierModelMap> = {
  orchestrator: {
    primary: { name: "claude-haiku-4-5", provider: "anthropic" },
    fallback: { name: "gpt-4o-mini", provider: "openai" },
  },
  generator: {
    primary: { name: "gpt-4o-mini", provider: "openai" },
    fallback: { name: "claude-haiku-4-5", provider: "anthropic" },
  },
  validator: {
    primary: { name: "claude-haiku-4-5", provider: "anthropic" },
    fallback: { name: "gpt-4o-mini", provider: "openai" },
  },
  indexer: {
    primary: { name: "claude-haiku-4-5", provider: "anthropic" },
    fallback: { name: "gpt-4o-mini", provider: "openai" },
  },
  adversarial: {
    primary: { name: "claude-haiku-4-5", provider: "anthropic" },
    fallback: { name: "gpt-4o-mini", provider: "openai" },
  },
};

/**
 * MEDIUM tier — balanced quality/cost.
 * Used for: code generation, planning, OODA orient+decide.
 * Target: < $0.02 per call.
 */
const MEDIUM_TIER: Record<ModelRole, TierModelMap> = {
  orchestrator: {
    primary: { name: "claude-sonnet-4-6", provider: "anthropic" },
    fallback: { name: "gpt-4.1", provider: "openai" },
  },
  generator: {
    primary: { name: "gpt-4.1", provider: "openai" },
    fallback: { name: "o4-mini", provider: "openai" },
  },
  validator: {
    primary: { name: "o4-mini", provider: "openai" },
    fallback: { name: "claude-haiku-4-5", provider: "anthropic" },
  },
  indexer: {
    primary: { name: "claude-haiku-4-5", provider: "anthropic" },
    fallback: { name: "gpt-4o-mini", provider: "openai" },
  },
  adversarial: {
    primary: { name: "claude-sonnet-4-6", provider: "anthropic" },
    fallback: { name: "gpt-4.1", provider: "openai" },
  },
};

/**
 * EXPERT tier — premium quality, complex tasks.
 * Used for: architecture decisions, complex multi-file fixes, critical reviews.
 * Target: < $0.10 per call.
 */
const EXPERT_TIER: Record<ModelRole, TierModelMap> = {
  orchestrator: {
    primary: { name: "claude-sonnet-4-6", provider: "anthropic" },
    fallback: { name: "o3", provider: "openai" },
  },
  generator: {
    primary: { name: "claude-sonnet-4-6", provider: "anthropic" },
    fallback: { name: "gpt-4.1", provider: "openai" },
  },
  validator: {
    primary: { name: "o3", provider: "openai" },
    fallback: { name: "claude-sonnet-4-6", provider: "anthropic" },
  },
  indexer: {
    primary: { name: "claude-haiku-4-5", provider: "anthropic" },
    fallback: { name: "gpt-4o-mini", provider: "openai" },
  },
  adversarial: {
    primary: { name: "claude-sonnet-4-6", provider: "anthropic" },
    fallback: { name: "o3", provider: "openai" },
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
  orchestrator: "medium",   // Claude OAuth makes this free regardless
  generator: "medium",      // GPT-4.1 for code generation
  validator: "normal",      // Haiku for lightweight checks
  indexer: "normal",        // Haiku for intent extraction
  adversarial: "medium",    // Sonnet for local adversarial (M47 for PR-level)
};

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
   * Falls back to the tier's fallback model when circuit is open.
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

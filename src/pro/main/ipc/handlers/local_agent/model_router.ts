/**
 * ModelRouter — ADR-006 OODA
 *
 * Routes LLM calls to the appropriate model per role with circuit breaker
 * protection (tiered backoff: 5 min → 15 min → 1 h).
 *
 * Roles:
 *   orchestrator  → claude-sonnet-4-6  (fallback: gpt-4o)
 *   generator     → gpt-4o             (fallback: claude-sonnet-4-6)
 *   validator     → codex-cli          (fallback: claude-haiku-4-5)
 */

import log from "electron-log";
import { LargeLanguageModel } from "@/lib/schemas";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type ModelRole = "orchestrator" | "generator" | "validator";

/**
 * When the orchestrator circuit is open and GPT-4o takes over, callers
 * should prepend this note as a system prompt so the model understands
 * its architectural constraints.
 */
export const ORCHESTRATOR_FALLBACK_SYSTEM_NOTE =
  "[FALLBACK MODE] You are acting as an architectural orchestrator. " +
  "Be conservative in your decisions. Prefer minimal changes. " +
  "Reject any proposed changes that remove existing functionality without explicit user request.";

// ---------------------------------------------------------------------------
// Internal types
// ---------------------------------------------------------------------------

interface CircuitBreakerState {
  role: ModelRole;
  /** Consecutive errors within the current 1-minute window. */
  errorCount: number;
  /** Timestamp of the last recorded error (ms). */
  lastErrorAt: number;
  /** Timestamp after which the circuit is considered closed again (ms). 0 = closed. */
  openUntil: number;
  /** How many times this circuit has tripped in total (used for tiered backoff). */
  tripCount: number;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const ERROR_THRESHOLD = 3; // errors within the window before opening
const ERROR_WINDOW_MS = 60_000; // 1-minute sliding window

/** Tiered open durations in ms, indexed by (tripCount - 1), capped at last entry. */
const TRIP_DURATIONS_MS: number[] = [
  5 * 60_000,  // tripCount = 1  → 5 min
  15 * 60_000, // tripCount = 2  → 15 min
  60 * 60_000, // tripCount = 3+ → 60 min
];

/** Primary model per role. */
const PRIMARY_MODEL: Record<ModelRole, LargeLanguageModel> = {
  orchestrator: { name: "claude-sonnet-4-6", provider: "anthropic" },
  generator: { name: "gpt-4o", provider: "openai" },
  validator: { name: "codex-cli", provider: "openai" },
};

/** Fallback model per role. */
const FALLBACK_MODEL: Record<ModelRole, LargeLanguageModel> = {
  orchestrator: { name: "gpt-4o", provider: "openai" },
  generator: { name: "claude-sonnet-4-6", provider: "anthropic" },
  validator: { name: "claude-haiku-4-5", provider: "anthropic" },
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function neutralBreaker(role: ModelRole): CircuitBreakerState {
  return {
    role,
    errorCount: 0,
    lastErrorAt: 0,
    openUntil: 0,
    tripCount: 0,
  };
}

function tripDurationMs(tripCount: number): number {
  const idx = Math.min(tripCount - 1, TRIP_DURATIONS_MS.length - 1);
  return TRIP_DURATIONS_MS[idx];
}

// ---------------------------------------------------------------------------
// ModelRouter
// ---------------------------------------------------------------------------

export class ModelRouter {
  private readonly circuitBreakers: Map<ModelRole, CircuitBreakerState>;

  constructor() {
    this.circuitBreakers = new Map<ModelRole, CircuitBreakerState>([
      ["orchestrator", neutralBreaker("orchestrator")],
      ["generator", neutralBreaker("generator")],
      ["validator", neutralBreaker("validator")],
    ]);
  }

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------

  /**
   * Returns the model configuration for the given role.
   * Falls back to the secondary model when the circuit is open.
   */
  getModelForRole(role: ModelRole): LargeLanguageModel {
    this.cleanExpiredBreakers();

    if (this.isOpen(role)) {
      const fallback = FALLBACK_MODEL[role];
      log.info(
        `[ModelRouter] Circuit OPEN for role="${role}" — using fallback model "${fallback.name}" (provider="${fallback.provider}")`,
      );
      return fallback;
    }

    return PRIMARY_MODEL[role];
  }

  /**
   * Records a call error for the role.
   * Opens the circuit when errorCount reaches the threshold within the window.
   */
  recordError(role: ModelRole): void {
    this.cleanExpiredBreakers();

    const state = this.getOrCreateBreaker(role);
    const now = Date.now();

    // Reset counter if the last error is outside the sliding window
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
          `(tripCount=${state.tripCount}, duration=${duration / 60_000} min, ` +
          `openUntil=${new Date(state.openUntil).toISOString()})`,
      );
    }
  }

  /**
   * Records a successful call.
   * Resets the errorCount but preserves tripCount (history is never erased).
   */
  recordSuccess(role: ModelRole): void {
    const state = this.getOrCreateBreaker(role);
    const wasOpen = this.isOpen(role);

    state.errorCount = 0;
    state.lastErrorAt = 0;

    if (wasOpen) {
      state.openUntil = 0;
      log.info(
        `[ModelRouter] Circuit CLOSED for role="${role}" after successful call`,
      );
    }
  }

  /**
   * Returns true when the circuit breaker for the role is currently open
   * (i.e., the role's primary model should not be used).
   */
  isOpen(role: ModelRole): boolean {
    const state = this.circuitBreakers.get(role);
    if (!state) return false;
    if (state.openUntil === 0) return false;
    return Date.now() < state.openUntil;
  }

  /**
   * Returns a snapshot of all circuit breaker states suitable for logging
   * and metrics emission.
   */
  getCircuitBreakerStatus(): Record<
    ModelRole,
    { isOpen: boolean; openUntil: number; tripCount: number }
  > {
    const roles: ModelRole[] = ["orchestrator", "generator", "validator"];
    return Object.fromEntries(
      roles.map((role) => {
        const state = this.getOrCreateBreaker(role);
        return [
          role,
          {
            isOpen: this.isOpen(role),
            openUntil: state.openUntil,
            tripCount: state.tripCount,
          },
        ];
      }),
    ) as Record<ModelRole, { isOpen: boolean; openUntil: number; tripCount: number }>;
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  /**
   * Resets errorCount on closed circuits whose last error is older than the
   * 1-minute window, so stale counts do not contribute to future trips.
   */
  private cleanExpiredBreakers(): void {
    const now = Date.now();

    for (const state of this.circuitBreakers.values()) {
      // Only touch closed circuits with stale error counts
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

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

export const modelRouter = new ModelRouter();

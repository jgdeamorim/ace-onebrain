import log from "electron-log";
import type { RedisClientType } from "redis";

// ─── Model pricing table (M47 conf=0.91, 2026-04-01) ─────────────────────────
//
// Costs in USD per 1 token (not per 1M — avoids float multiplication errors).
// Source: .brain/code-map/provider-pricing-2026-04.json
//
// IMPORTANT for o4-mini:
//   reasoning tokens are billed as OUTPUT but are NOT in response.text.
//   They appear in completion_tokens_details.reasoning_tokens of the API response.
//   Use recordModelCost() with reasoningTokens param — NOT recordCost() directly.
interface ModelPricing {
  inputPerToken: number;   // USD per input token
  outputPerToken: number;  // USD per output token (includes reasoning tokens for o-series)
}

const MODEL_PRICING: Record<string, ModelPricing> = {
  // OpenAI
  "gpt-4.1-nano":       { inputPerToken: 0.10 / 1_000_000,  outputPerToken: 0.40 / 1_000_000  },
  "gpt-4.1-mini":       { inputPerToken: 0.40 / 1_000_000,  outputPerToken: 1.60 / 1_000_000  },
  "gpt-4.1":            { inputPerToken: 2.00 / 1_000_000,  outputPerToken: 8.00 / 1_000_000  },
  "gpt-4o-mini":        { inputPerToken: 0.15 / 1_000_000,  outputPerToken: 0.60 / 1_000_000  },
  "o4-mini":            { inputPerToken: 1.10 / 1_000_000,  outputPerToken: 4.40 / 1_000_000  },
  "o3":                 { inputPerToken: 2.00 / 1_000_000,  outputPerToken: 8.00 / 1_000_000  },
  // Embeddings (per token, input only)
  "text-embedding-3-small": { inputPerToken: 0.02 / 1_000_000, outputPerToken: 0 },
  "text-embedding-3-large": { inputPerToken: 0.13 / 1_000_000, outputPerToken: 0 },
  // Anthropic
  "claude-haiku-3":     { inputPerToken: 0.25 / 1_000_000,  outputPerToken: 1.25 / 1_000_000  },
  "claude-haiku-3-5":   { inputPerToken: 0.80 / 1_000_000,  outputPerToken: 4.00 / 1_000_000  },
  "claude-haiku-4-5":   { inputPerToken: 1.00 / 1_000_000,  outputPerToken: 5.00 / 1_000_000  },
  "claude-sonnet-4-6":  { inputPerToken: 3.00 / 1_000_000,  outputPerToken: 15.00 / 1_000_000 },
  "claude-opus-4-6":    { inputPerToken: 5.00 / 1_000_000,  outputPerToken: 25.00 / 1_000_000 },
  // OAuth bridge = $0 (no API cost)
  "claude-oauth":       { inputPerToken: 0, outputPerToken: 0 },
};

/** Known o-series models where reasoningTokens must be tracked separately. */
const O_SERIES_MODELS = new Set(["o4-mini", "o3", "o1", "o1-mini", "o1-preview"]);

/**
 * Compute USD cost for a model call.
 * For o-series: reasoningTokens are billed at outputPerToken rate and must be
 * passed explicitly (invisible in response.text but present in API response).
 */
export function computeModelCallCost(
  modelName: string,
  inputTokens: number,
  outputTokens: number,
  reasoningTokens = 0,
): number {
  const pricing = MODEL_PRICING[modelName];
  if (!pricing) {
    // Unknown model — use conservative estimate (gpt-4.1-mini rate)
    log.scope("budget_guard").warn(
      `computeModelCallCost: unknown model "${modelName}" — using gpt-4.1-mini pricing`,
    );
    return computeModelCallCost("gpt-4.1-mini", inputTokens, outputTokens, reasoningTokens);
  }

  const inputCost = inputTokens * pricing.inputPerToken;
  // For o-series: reasoning tokens are billed at output rate
  const effectiveOutputTokens = O_SERIES_MODELS.has(modelName)
    ? outputTokens + reasoningTokens
    : outputTokens;
  const outputCost = effectiveOutputTokens * pricing.outputPerToken;

  return inputCost + outputCost;
}

const logger = log.scope("budget_guard");

// ─── BudgetGuard ─────────────────────────────────────────────────────────────
//
// M47 Shadow Cache pattern:
// - checkSync() reads in-memory cache only (zero I/O — true kill switch)
// - checkAsync() queries Redis ledger and updates the cache
// - updateLocalCache() called after each checkAsync() or Redis pub/sub signal
//
// checkSync() is the fast-path guard before EACH LLM call.
// checkAsync() is called before EACH new OODA phase (mandatory).

const DAILY_LEDGER_KEY = "ace:budget:onebrain:daily";
const GLOBAL_KILL_KEY = "ace:budget:onebrain:kill";

export interface BudgetStatus {
  allowed: boolean;
  dailyUsageUSD: number;
  dailyLimitUSD: number;
  isKillSwitchActive: boolean;
  reason?: string;
}

export class BudgetGuard {
  private isKillSwitchActive = false;
  private currentDailyUsageUSD = 0;
  private dailyLimitUSD: number;
  private redis: RedisClientType | null;
  private lastSyncAt = 0;

  constructor(redis: RedisClientType | null, dailyLimitUSD = 10) {
    this.redis = redis;
    this.dailyLimitUSD = dailyLimitUSD;
  }

  /**
   * Synchronous kill switch check (M47: zero I/O, reads memory only).
   * Returns false if the global kill switch is active OR daily limit exceeded.
   * Must be called BEFORE each LLM call in the handler loop.
   */
  checkSync(): BudgetStatus {
    if (this.isKillSwitchActive) {
      return {
        allowed: false,
        dailyUsageUSD: this.currentDailyUsageUSD,
        dailyLimitUSD: this.dailyLimitUSD,
        isKillSwitchActive: true,
        reason: "Global kill switch active",
      };
    }
    if (this.currentDailyUsageUSD >= this.dailyLimitUSD) {
      return {
        allowed: false,
        dailyUsageUSD: this.currentDailyUsageUSD,
        dailyLimitUSD: this.dailyLimitUSD,
        isKillSwitchActive: false,
        reason: `Daily budget exceeded: $${this.currentDailyUsageUSD.toFixed(4)} / $${this.dailyLimitUSD}`,
      };
    }
    return {
      allowed: true,
      dailyUsageUSD: this.currentDailyUsageUSD,
      dailyLimitUSD: this.dailyLimitUSD,
      isKillSwitchActive: false,
    };
  }

  /**
   * Async check against Redis ledger (M47: mandatory before each new OODA phase).
   * Updates the local Shadow Cache after fetch.
   */
  async checkAsync(): Promise<BudgetStatus> {
    if (!this.redis) return this.checkSync();
    try {
      const [usageRaw, killRaw] = await Promise.all([
        this.redis.get(DAILY_LEDGER_KEY),
        this.redis.get(GLOBAL_KILL_KEY),
      ]);
      this.updateLocalCache(
        usageRaw ? parseFloat(usageRaw) : 0,
        killRaw === "1",
      );
      this.lastSyncAt = Date.now();
    } catch (err) {
      logger.warn("BudgetGuard.checkAsync Redis error (using cached state):", err);
    }
    return this.checkSync();
  }

  /**
   * Record LLM call cost and update Redis ledger.
   * For simple usage tracking when cost is pre-computed.
   */
  async recordCost(costUSD: number): Promise<void> {
    this.currentDailyUsageUSD += costUSD;
    if (!this.redis) return;
    try {
      await this.redis.incrByFloat(DAILY_LEDGER_KEY, costUSD);
      // Set TTL to end of current day if not already set
      await this.redis.expire(DAILY_LEDGER_KEY, this.secondsUntilMidnight());
    } catch (err) {
      logger.warn("BudgetGuard.recordCost Redis error:", err);
    }
  }

  /**
   * Record cost for a model call using the built-in pricing table.
   *
   * M47 fix (#27): o4-mini reasoning tokens are billed as output tokens but do NOT
   * appear in response.text. Pass reasoningTokens from:
   *   response.providerMetadata?.openai?.reasoningTokens
   *   OR completion_tokens_details.reasoning_tokens in the raw API response.
   *
   * For o-series models, total cost = input + (outputTokens + reasoningTokens) * outputRate.
   * Omitting reasoningTokens causes 2-4x underestimation of actual cost.
   *
   * Week-1 safety: if modelName is an o-series and reasoningTokens === 0,
   * this method logs a warning (likely caller forgot to pass them).
   */
  async recordModelCost(
    modelName: string,
    inputTokens: number,
    outputTokens: number,
    reasoningTokens = 0,
  ): Promise<void> {
    if (O_SERIES_MODELS.has(modelName) && reasoningTokens === 0) {
      logger.warn(
        `BudgetGuard.recordModelCost: o-series model "${modelName}" called with ` +
          `reasoningTokens=0 — cost may be underestimated 2-4x. ` +
          `Pass reasoningTokens from response.providerMetadata?.openai?.reasoningTokens`,
      );
    }

    const costUSD = computeModelCallCost(modelName, inputTokens, outputTokens, reasoningTokens);
    logger.debug(
      `recordModelCost: ${modelName} — ` +
        `in=${inputTokens} out=${outputTokens} reason=${reasoningTokens} ` +
        `cost=$${costUSD.toFixed(6)}`,
    );
    await this.recordCost(costUSD);
  }

  /**
   * Update the in-memory Shadow Cache (M47 pattern).
   * Called after checkAsync() or via Redis pub/sub notification.
   */
  updateLocalCache(usageUSD: number, isKillSwitchActive: boolean): void {
    this.currentDailyUsageUSD = usageUSD;
    this.isKillSwitchActive = isKillSwitchActive;
  }

  /**
   * Activate global kill switch (writes to Redis + updates local cache).
   */
  async activateKillSwitch(reason = "Manual kill"): Promise<void> {
    logger.warn(`BudgetGuard: kill switch activated — ${reason}`);
    this.isKillSwitchActive = true;
    if (!this.redis) return;
    try {
      await this.redis.set(GLOBAL_KILL_KEY, "1");
    } catch {
      // Already set locally — non-fatal
    }
  }

  private secondsUntilMidnight(): number {
    const now = new Date();
    const midnight = new Date(now);
    midnight.setHours(24, 0, 0, 0);
    return Math.floor((midnight.getTime() - now.getTime()) / 1000);
  }
}

import log from "electron-log";
import type { RedisClientType } from "redis";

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

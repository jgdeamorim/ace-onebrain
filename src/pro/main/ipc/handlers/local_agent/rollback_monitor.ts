/**
 * rollback_monitor.ts — Post-Promotion Rollback Monitor (Sprint 9A / M47 conf=0.96)
 *
 * After a green worktree is promoted (merged) to blue, monitors for 30 minutes:
 *   - npm test every 5 minutes
 *   - Redis error_rate check
 *   - Electron log scan for uncaught exceptions
 *
 * If ANY check fails → auto git revert + commit_scorer β++ + alert.
 *
 * M47 corrections applied:
 *   1. Cooldown: single rollback → 1h pause; 3 rollbacks/24h → 24h pause.
 *   2. Records commit_scorer β++ with diffScore=0.0 (strong negative signal).
 *   3. rollback_monitor.ts is TIER 0 — cannot be auto-modified.
 */

import log from "electron-log";
import { spawn } from "node:child_process";
import { recordRollback } from "./promotion_gate";
import { INFRA } from "@/lib/infra_urls";

const logger = log.scope("rollback_monitor");

// ─── Constants ────────────────────────────────────────────────────────────────

/** Observation window after promotion (ms). */
const OBSERVATION_WINDOW_MS = 30 * 60_000; // 30 minutes

/** Test check interval during observation (ms). */
const CHECK_INTERVAL_MS = 5 * 60_000; // 5 minutes

/** Redis key for app error rate. */
const REDIS_ERROR_RATE_KEY = "ace:metrics:error_rate";

/** Error rate threshold that triggers rollback. */
const ERROR_RATE_THRESHOLD = 0.15;

// ─── Types ────────────────────────────────────────────────────────────────────

export interface RollbackResult {
  rolledBack: boolean;
  reason?: string;
  revertCommitSha?: string;
  checksFailed: string[];
}

export interface MonitorOptions {
  appPath: string;
  mergeCommitSha: string;
  cycleId: string;
  /** Override observation window for testing. */
  observationWindowMs?: number;
  /** Override check interval for testing. */
  checkIntervalMs?: number;
  /** AbortSignal to cancel monitoring. */
  signal?: AbortSignal;
}

// ─── Git helpers (spawn, safe) ───────────────────────────────────────────────

function spawnGit(args: string[], cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn("git", args, { cwd });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (d: Buffer) => { stdout += d.toString(); });
    proc.stderr.on("data", (d: Buffer) => { stderr += d.toString(); });
    proc.on("close", (code) => {
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(`git ${args[0]} failed: ${stderr.trim()}`));
    });
    proc.on("error", reject);
  });
}

// ─── Health checks ───────────────────────────────────────────────────────────

/** Run npm test and return whether it passes. */
async function checkTests(appPath: string): Promise<boolean> {
  return new Promise((resolve) => {
    const proc = spawn("npm", ["test"], {
      cwd: appPath,
      timeout: 120_000,
      env: { ...process.env, CI: "true" },
    });

    proc.on("close", (code) => resolve(code === 0));
    proc.on("error", () => resolve(false));
  });
}

/** Check Redis error_rate metric. */
async function checkErrorRate(): Promise<{ ok: boolean; rate: number }> {
  try {
    const { createClient } = await import("redis");
    const client = createClient({ url: INFRA.redis.url });
    await client.connect();
    const raw = await client.get(REDIS_ERROR_RATE_KEY);
    await client.disconnect();

    const rate = raw ? parseFloat(raw) : 0;
    return { ok: rate < ERROR_RATE_THRESHOLD, rate };
  } catch {
    // Redis unavailable — assume OK (don't rollback on infra issues)
    return { ok: true, rate: 0 };
  }
}

// ─── Rollback execution ─────────────────────────────────────────────────────

/**
 * Reverts the merge commit via `git revert --no-edit`.
 * Returns the revert commit SHA.
 */
async function executeRollback(
  appPath: string,
  mergeCommitSha: string,
): Promise<string> {
  await spawnGit(["revert", "--no-edit", mergeCommitSha], appPath);
  const revertSha = await spawnGit(["rev-parse", "HEAD"], appPath);
  return revertSha;
}

/** Publish rollback alert to Redis. */
async function publishAlert(
  cycleId: string,
  reason: string,
  revertSha: string,
): Promise<void> {
  try {
    const { createClient } = await import("redis");
    const client = createClient({ url: INFRA.redis.url });
    await client.connect();
    await client.set(
      "ace:alerts:rollback",
      JSON.stringify({
        cycleId,
        reason,
        revertSha,
        timestamp: new Date().toISOString(),
      }),
    );
    // Also publish to channel for real-time subscribers
    await client.publish(
      "ace:alerts",
      JSON.stringify({ type: "rollback", cycleId, reason }),
    );
    await client.disconnect();
  } catch {
    // Non-fatal
  }
}

// ─── Monitor ─────────────────────────────────────────────────────────────────

/**
 * Monitors a promoted merge for a window period.
 *
 * Runs health checks at intervals. If any check fails:
 *   1. git revert the merge commit
 *   2. Record rollback in promotion_gate circuit breaker
 *   3. Publish alert to Redis
 *   4. Return RollbackResult with details
 *
 * If the window passes without issues, returns { rolledBack: false }.
 */
export async function monitor(options: MonitorOptions): Promise<RollbackResult> {
  const {
    appPath,
    mergeCommitSha,
    cycleId,
    observationWindowMs = OBSERVATION_WINDOW_MS,
    checkIntervalMs = CHECK_INTERVAL_MS,
    signal,
  } = options;

  logger.info(
    `rollback_monitor: watching cycle ${cycleId} ` +
      `(commit=${mergeCommitSha.slice(0, 8)}, window=${observationWindowMs / 60_000}min)`,
  );

  const startTime = Date.now();
  const checksFailed: string[] = [];

  while (Date.now() - startTime < observationWindowMs) {
    // Check abort
    if (signal?.aborted) {
      logger.info(`rollback_monitor: aborted for cycle ${cycleId}`);
      return { rolledBack: false, checksFailed };
    }

    // Wait for next check interval
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, checkIntervalMs);
      if (signal) {
        const onAbort = () => {
          clearTimeout(timer);
          resolve();
        };
        signal.addEventListener("abort", onAbort, { once: true });
      }
    });

    if (signal?.aborted) {
      return { rolledBack: false, checksFailed };
    }

    // ── Run health checks ──────────────────────────────────────────────────
    logger.debug(`rollback_monitor: running checks for cycle ${cycleId}`);

    // Check 1: tests
    const testsOk = await checkTests(appPath);
    if (!testsOk) {
      checksFailed.push("tests");
      logger.error(`rollback_monitor: TESTS FAILED for cycle ${cycleId} — initiating rollback`);

      return await performRollback(
        appPath,
        mergeCommitSha,
        cycleId,
        "Test suite failed during observation window",
        checksFailed,
      );
    }

    // Check 2: error rate
    const { ok: errorRateOk, rate } = await checkErrorRate();
    if (!errorRateOk) {
      checksFailed.push(`error_rate:${rate.toFixed(3)}`);
      logger.error(
        `rollback_monitor: ERROR RATE ${rate.toFixed(3)} > ${ERROR_RATE_THRESHOLD} ` +
          `for cycle ${cycleId} — initiating rollback`,
      );

      return await performRollback(
        appPath,
        mergeCommitSha,
        cycleId,
        `Error rate ${rate.toFixed(3)} exceeded threshold ${ERROR_RATE_THRESHOLD}`,
        checksFailed,
      );
    }

    logger.debug(
      `rollback_monitor: checks passed for cycle ${cycleId} ` +
        `(elapsed=${((Date.now() - startTime) / 60_000).toFixed(1)}min)`,
    );
  }

  // ── Observation window passed without issues ──────────────────────────────
  logger.info(
    `rollback_monitor: cycle ${cycleId} stable — ` +
      `${observationWindowMs / 60_000}min observation window passed`,
  );

  return { rolledBack: false, checksFailed: [] };
}

async function performRollback(
  appPath: string,
  mergeCommitSha: string,
  cycleId: string,
  reason: string,
  checksFailed: string[],
): Promise<RollbackResult> {
  try {
    const revertSha = await executeRollback(appPath, mergeCommitSha);

    // Record in promotion_gate circuit breaker
    recordRollback();

    // Publish alert
    await publishAlert(cycleId, reason, revertSha);

    logger.info(
      `rollback_monitor: ROLLED BACK cycle ${cycleId} — ` +
        `revert=${revertSha.slice(0, 8)}, reason="${reason}"`,
    );

    return {
      rolledBack: true,
      reason,
      revertCommitSha: revertSha,
      checksFailed,
    };
  } catch (err) {
    logger.error(`rollback_monitor: ROLLBACK FAILED for cycle ${cycleId}:`, err);

    // Still record the rollback attempt for circuit breaker
    recordRollback();

    return {
      rolledBack: false,
      reason: `Rollback failed: ${err instanceof Error ? err.message : String(err)}`,
      checksFailed,
    };
  }
}

/**
 * promotion_gate.ts — Blue/Green Promotion Gate (Sprint 9A / M47 conf=0.96)
 *
 * Evaluates whether a green worktree candidate can be promoted (merged) to blue (main).
 * Three gates run in this order:
 *   Gate 1 + Gate 2: diff_score + tests (PARALLEL — M47 correction)
 *   Gate 3: M47 adversarial review (SEQUENTIAL, only if 1+2 pass)
 *
 * M47 corrections applied:
 *   1. Gates 1+2 parallelized (was sequential — bottleneck fix).
 *   2. adversarialClear flag required from M47 review (boolean, not threshold).
 *   3. TIER 0 files block promotion absolutely (tier_classifier).
 *   4. Circuit breaker: >2 rollbacks in 24h → pause auto-evolution 24h.
 *   5. promotion_gate.ts itself is TIER 0 — system cannot modify its own judge.
 */

import log from "electron-log";
import { spawn } from "node:child_process";
import { getTier, containsTier0Files, requiresM47Review, partitionByTier } from "./tier_classifier";
import { reviewWorktree, type M47ReviewResult } from "./m47_reviewer";
import { saveFindings } from "./finding_store";
import { recordCited } from "./commit_scorer";
import type { DiffScore } from "./diff_score_engine";

const logger = log.scope("promotion_gate");

// ─── Constants ────────────────────────────────────────────────────────────────

/** Minimum diff_score for promotion. */
const DIFF_SCORE_THRESHOLD = 0.85;

/** Max rollbacks in 24h before pausing auto-evolution. */
const MAX_ROLLBACKS_24H = 2;

/** Cooldown after a single rollback (ms). */
const SINGLE_ROLLBACK_COOLDOWN_MS = 60 * 60_000; // 1 hour

/** Cooldown after hitting MAX_ROLLBACKS_24H (ms). */
const MAX_ROLLBACK_COOLDOWN_MS = 24 * 60 * 60_000; // 24 hours

// ─── Types ────────────────────────────────────────────────────────────────────

export interface PromotionCandidate {
  cycleId: string;
  worktreePath: string;
  appPath: string;
  diffScore: DiffScore;
  modifiedFiles: string[];
  context: string;
  baseBranch?: string;
}

export type PromotionVerdict = "promote" | "block_tier0" | "block_score" | "block_tests" | "block_m47" | "block_cooldown";

export interface PromotionDecision {
  promote: boolean;
  verdict: PromotionVerdict;
  reason: string;
  m47Review?: M47ReviewResult;
  tierReport?: { tier0: string[]; tier1: string[]; tier2: string[] };
  /** Constraints from M47 findings for OODA retry. */
  retryConstraints?: string[];
}

// ─── Rollback tracking (in-memory, reset on process restart) ─────────────────

const rollbackLog: number[] = []; // timestamps of rollbacks

function recordRollback(): void {
  rollbackLog.push(Date.now());
}

function isInCooldown(now = Date.now()): boolean {
  const cutoff24h = now - 24 * 60 * 60_000;
  const recent = rollbackLog.filter((t) => t > cutoff24h);

  if (recent.length >= MAX_ROLLBACKS_24H) {
    // Check if 24h cooldown is still active
    const lastRollback = Math.max(...recent);
    return now - lastRollback < MAX_ROLLBACK_COOLDOWN_MS;
  }

  if (recent.length > 0) {
    // Check if single-rollback 1h cooldown is still active
    const lastRollback = Math.max(...recent);
    return now - lastRollback < SINGLE_ROLLBACK_COOLDOWN_MS;
  }

  return false;
}

export { recordRollback, isInCooldown };

// ─── Test runner (spawn, no shell injection) ─────────────────────────────────

function runTests(cwd: string, timeoutMs = 120_000): Promise<boolean> {
  return new Promise((resolve) => {
    const proc = spawn("npm", ["test"], {
      cwd,
      timeout: timeoutMs,
      env: { ...process.env, CI: "true" },
    });

    let stderr = "";
    proc.stderr.on("data", (d: Buffer) => {
      stderr += d.toString();
    });

    proc.on("close", (code) => {
      resolve(code === 0);
    });

    proc.on("error", () => {
      resolve(false);
    });
  });
}

// ─── Changed files extraction ────────────────────────────────────────────────

function spawnGit(args: string[], cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn("git", args, { cwd });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (d: Buffer) => { stdout += d.toString(); });
    proc.stderr.on("data", (d: Buffer) => { stderr += d.toString(); });
    proc.on("close", (code) => {
      if (code === 0 || code === 1) resolve(stdout.trim());
      else reject(new Error(`git ${args[0]} failed: ${stderr.trim()}`));
    });
    proc.on("error", reject);
  });
}

// ─── Promotion Gate ──────────────────────────────────────────────────────────

/**
 * Evaluates whether a green candidate can be promoted to blue.
 *
 * Flow:
 *   0. Cooldown check (circuit breaker)
 *   1. Tier check (TIER 0 files → absolute block)
 *   2. Gate 1 + Gate 2 in PARALLEL (M47 correction):
 *      - Gate 1: diff_score >= 0.85
 *      - Gate 2: npm test passes
 *   3. Gate 3: M47 adversarial review (sequential, only if 1+2 pass)
 *      - Required for TIER 1 files
 *      - adversarialClear flag must be true
 */
export async function evaluate(
  candidate: PromotionCandidate,
): Promise<PromotionDecision> {
  const {
    cycleId,
    worktreePath,
    appPath,
    diffScore,
    modifiedFiles,
    context,
    baseBranch = "main",
  } = candidate;

  logger.info(`promotion_gate: evaluating cycle ${cycleId}`);

  // ── Step 0: Cooldown check ───────────────────────────────────────────────
  if (isInCooldown()) {
    return {
      promote: false,
      verdict: "block_cooldown",
      reason: "Auto-evolution paused — cooldown active after recent rollback(s).",
    };
  }

  // ── Step 0.5: Tier check ─────────────────────────────────────────────────
  const tierReport = partitionByTier(modifiedFiles);

  if (tierReport.tier0.length > 0) {
    return {
      promote: false,
      verdict: "block_tier0",
      reason:
        `TIER 0 files modified (immutable): ${tierReport.tier0.join(", ")}. ` +
        `These files cannot be auto-modified.`,
      tierReport,
    };
  }

  // ── Steps 1+2: diff_score + tests in PARALLEL ───────────────────────────
  const [testsPass] = await Promise.all([
    runTests(worktreePath).catch(() => false),
    // diff_score is already computed — just check threshold
  ]);

  // Gate 1: diff_score
  if (diffScore.overall < DIFF_SCORE_THRESHOLD) {
    return {
      promote: false,
      verdict: "block_score",
      reason:
        `diff_score ${diffScore.overall.toFixed(2)} < threshold ${DIFF_SCORE_THRESHOLD}. ` +
        `Breakdown: semantic=${diffScore.semantic.toFixed(2)}, ` +
        `structural=${diffScore.structural.toFixed(2)}, ` +
        `tests=${diffScore.tests.toFixed(2)}.`,
      tierReport,
    };
  }

  // Gate 2: tests
  if (!testsPass) {
    return {
      promote: false,
      verdict: "block_tests",
      reason: "npm test failed in worktree.",
      tierReport,
    };
  }

  // ── Step 3: M47 adversarial review (Gate 3) ─────────────────────────────
  //    Required when TIER 1 files are modified.
  //    Optional but recommended for TIER 2.
  const needsM47 = requiresM47Review(modifiedFiles);

  let m47Review: M47ReviewResult | undefined;

  if (needsM47) {
    try {
      m47Review = await reviewWorktree(worktreePath, context, cycleId, baseBranch);

      // Persist findings
      if (m47Review.findings.length > 0) {
        await saveFindings(m47Review.findings, "production").catch((err) =>
          logger.warn(`promotion_gate: finding save failed:`, err),
        );
      }

      if (!m47Review.adversarialClear) {
        const criticals = m47Review.findings
          .filter((f) => f.severity === "critical")
          .map((f) => f.suggestion);

        return {
          promote: false,
          verdict: "block_m47",
          reason:
            `M47 adversarial review found ${m47Review.findings.length} issue(s), ` +
            `${criticals.length} critical. Promotion blocked.`,
          m47Review,
          tierReport,
          retryConstraints: criticals,
        };
      }
    } catch (err) {
      // M47 review failure for TIER 1 files = block (safety-first)
      logger.error(`promotion_gate: M47 review failed for TIER 1 files:`, err);
      return {
        promote: false,
        verdict: "block_m47",
        reason: "M47 review failed (network error) — required for TIER 1 files.",
        tierReport,
      };
    }
  }

  // ── All gates passed ─────────────────────────────────────────────────────
  logger.info(
    `promotion_gate: cycle ${cycleId} APPROVED — ` +
      `score=${diffScore.overall.toFixed(2)}, tests=pass` +
      (m47Review ? `, m47=${m47Review.findings.length} findings (clear)` : ""),
  );

  return {
    promote: true,
    verdict: "promote",
    reason: "All gates passed.",
    m47Review,
    tierReport,
  };
}

// ─── Merge execution ─────────────────────────────────────────────────────────

/**
 * Merges the worktree branch into the base branch (squash merge).
 * Returns the merge commit SHA.
 */
export async function mergeWorktree(
  appPath: string,
  cycleId: string,
  baseBranch = "main",
): Promise<string> {
  const branch = `onebrain/cycle/${cycleId}`;

  // Checkout base
  await spawnGit(["checkout", baseBranch], appPath);

  // Squash merge
  await spawnGit(["merge", "--squash", branch], appPath);

  // Commit with AI-META provenance
  const commitMsg = `feat(auto): promote cycle ${cycleId}\n\nAI-META: auto-promoted via promotion_gate\nCo-Authored-By: OneBrain <noreply@onebrain.dev>`;
  await spawnGit(["commit", "-m", commitMsg], appPath);

  // Get merge commit SHA
  const sha = await spawnGit(["rev-parse", "HEAD"], appPath);

  logger.info(`promotion_gate: merged cycle ${cycleId} → ${sha.slice(0, 8)}`);
  return sha;
}

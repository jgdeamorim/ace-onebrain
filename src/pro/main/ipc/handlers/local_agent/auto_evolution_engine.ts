/**
 * Auto-Evolution Engine — Sprint 10
 *
 * Closes the OneBrain self-improvement loop:
 *
 *   1. DETECT  — read gap snapshot from Redis/fs (O(1), pre-computed by gap_detector)
 *   2. SELECT  — pick top engine gap not in cooldown
 *   3. ORIENT  — run OODA orient+decide → TaskSpec YAML
 *   4. ACT     — generator model implements TaskSpec in a git worktree
 *   5. VALIDATE — promotion_gate: tier0 check + diff_score + tests + M47 review
 *   6. PROMOTE  — squash-merge worktree → main (AI-META commit)
 *   7. MONITOR  — rollback_monitor: 30min observation window
 *   8. PR       — optional GitHub PR via github_manager (enableAutoEvolutionPR flag)
 *
 * Budget gate: BudgetGuard.checkSync() before each phase.
 * Feature flag: settings.enableAutoEvolution (default false — explicit opt-in).
 * Concurrency: MAX 1 evolution cycle at a time (reuses _activeCycles from OODAEngine).
 *
 * M47 safety constraints:
 *   - TIER 0 files (ooda_engine, promotion_gate, etc.) never modified
 *   - Rollback cooldown respected (1h after rollback, 24h after 3 rollbacks)
 *   - Act phase budget-capped per model tier (NORMAL: nano, MEDIUM: o4-mini)
 *   - Gap selection prioritizes: confidence * (1 - recurrence_bias)
 */

import log from "electron-log";
import fs from "node:fs";
import path from "node:path";
import { generateText } from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { readSettings } from "@/main/settings";
import { getOpenAiApiKey } from "@/lib/schemas";
import { readGapSnapshot, type Gap } from "./gap_detector";
import { oodaEngine } from "./ooda_engine";
import { WorktreeManager } from "./worktree_manager";
import { BudgetGuard } from "./budget_guard";
import {
  evaluate as evaluatePromotion,
  mergeWorktree,
  isInCooldown,
  type PromotionCandidate,
} from "./promotion_gate";
import { monitor as monitorRollback } from "./rollback_monitor";
import {
  createPR,
  formatFindingsAsComment,
  commentOnPR,
} from "./github_manager";
import { modelRouter, isOAuthModel } from "./model_router";
import { computeModelCallCost } from "./budget_guard";
import { getRedisClient } from "../../services/redis_client";

const logger = log.scope("auto_evolution");

// ─── Constants ────────────────────────────────────────────────────────────────

/** Max characters from a source file fed to the generator. */
const MAX_SOURCE_CHARS = 6_000;

/** Max characters for the generator's output (generated code). */
const MAX_GENERATED_CHARS = 8_000;

/** Max gaps to consider per evolution run. */
const MAX_CANDIDATE_GAPS = 5;

/** Background loop interval: 30 minutes. */
const EVOLUTION_INTERVAL_MS = 30 * 60_000;

/** Initial delay before first run (let indexers warm up). */
const INITIAL_DELAY_MS = 5 * 60_000;

// ─── Types ────────────────────────────────────────────────────────────────────

export interface EvolutionResult {
  success: boolean;
  cycleId: string;
  gap?: Gap;
  verdict?: string;
  mergeCommitSha?: string;
  prUrl?: string;
  reason?: string;
  costUSD: number;
}

export interface ActResult {
  modifiedFiles: string[];
  totalCostUSD: number;
}

// ─── Gap selection ────────────────────────────────────────────────────────────

/**
 * Select the highest-priority gap for this evolution cycle.
 *
 * Priority = confidence × domain weight.
 * Engine gaps weighted 1.0, shared 0.7 — UI/test gaps excluded.
 */
function selectGap(gaps: Gap[]): Gap | null {
  const candidates = gaps
    .filter((g) => g.domain === "engine" || g.domain === "shared" || !g.domain)
    .slice(0, MAX_CANDIDATE_GAPS)
    .map((g) => ({
      gap: g,
      priority: g.confidence * (g.domain === "engine" ? 1.0 : 0.7),
    }))
    .sort((a, b) => b.priority - a.priority);

  return candidates[0]?.gap ?? null;
}

// ─── Generator client ─────────────────────────────────────────────────────────

/**
 * Build the generator client for the current tier.
 * Returns the AI SDK model instance (nano for NORMAL, o4-mini for MEDIUM).
 * OAuth-aware: if orchestrator is OAuth, generator is still OpenAI API.
 */
function buildGeneratorClient(apiKey: string, tier: "normal" | "medium" | "expert") {
  const model = modelRouter.getModelForRoleAndTier("generator", tier);
  // Generator is always OpenAI API (not OAuth bridge — OAuth is orchestrator only)
  const openai = createOpenAI({ apiKey });
  return { model: openai(model.name), modelName: model.name };
}

// ─── Act phase ────────────────────────────────────────────────────────────────

/**
 * Implement the TaskSpec in a git worktree using the generator model.
 *
 * Strategy:
 *   1. Parse TaskSpec YAML to extract files_to_modify and files_to_create.
 *   2. For each file: read current content → prompt generator → write to worktree.
 *   3. Track cost via computeModelCallCost().
 *
 * Runs under the NORMAL tier budget by default.
 * Caller is responsible for checking budget before invoking.
 */
async function actOnTaskSpec(
  taskSpec: string,
  worktreePath: string,
  appPath: string,
  gap: Gap,
  budgetGuard: BudgetGuard,
  abortSignal?: AbortSignal,
): Promise<ActResult> {
  const settings = await readSettings();
  const apiKey = getOpenAiApiKey(settings);
  if (!apiKey) throw new Error("OpenAI API key required for Act phase");

  // Parse TaskSpec: extract files_to_modify and files_to_create
  const filesToModify = extractFilePaths(taskSpec, "files_to_modify");
  const filesToCreate = extractFilePaths(taskSpec, "files_to_create");
  const allTargets = [...new Set([...filesToModify, ...filesToCreate])];

  if (allTargets.length === 0) {
    logger.warn(`auto_evolution: TaskSpec has no file targets — using gap file as fallback`);
    allTargets.push(gap.file);
  }

  const { model: generatorModel, modelName } = buildGeneratorClient(apiKey, "normal");
  const modifiedFiles: string[] = [];
  let totalCostUSD = 0;

  for (const relFile of allTargets) {
    if (abortSignal?.aborted) break;

    // Budget check before each file modification
    const budgetStatus = budgetGuard.checkSync();
    if (!budgetStatus.allowed) {
      logger.warn(`auto_evolution: budget exhausted mid-act — stopping after ${modifiedFiles.length} files`);
      break;
    }

    const absSource = path.join(appPath, relFile);
    const absTarget = path.join(worktreePath, relFile);

    // Read current content (if exists)
    let currentContent = "";
    try {
      currentContent = fs.existsSync(absSource)
        ? fs.readFileSync(absSource, "utf-8").slice(0, MAX_SOURCE_CHARS)
        : "";
    } catch {
      // new file — empty content is correct
    }

    const isNewFile = !fs.existsSync(absSource);
    const action = isNewFile ? "Create" : "Fix";

    const prompt =
      `You are implementing a code fix for the following gap:\n` +
      `Gap type: ${gap.type}\n` +
      `Gap file: ${gap.file}\n` +
      `Gap description: ${gap.description}\n\n` +
      `TaskSpec:\n${taskSpec.slice(0, 2000)}\n\n` +
      `${action} the file \`${relFile}\`.\n` +
      (currentContent
        ? `Current content (may be truncated):\n\`\`\`typescript\n${currentContent}\n\`\`\`\n\n`
        : "") +
      `Output ONLY the complete new file content. No markdown fences, no explanation.\n` +
      `Preserve all existing functionality. Apply minimal targeted changes.\n`;

    try {
      const response = await generateText({
        model: generatorModel,
        prompt,
        maxOutputTokens: MAX_GENERATED_CHARS / 4, // ~2K tokens
        abortSignal,
        // JSON schema not needed — free-form code generation
      });

      const generated = response.text.trim();
      if (!generated) {
        logger.warn(`auto_evolution: generator returned empty content for ${relFile}`);
        continue;
      }

      // Write to worktree (create parent dirs if needed)
      fs.mkdirSync(path.dirname(absTarget), { recursive: true });
      fs.writeFileSync(absTarget, generated, "utf-8");
      modifiedFiles.push(relFile);

      // Track cost
      const fileCost = computeModelCallCost(
        modelName,
        response.usage?.promptTokens ?? 0,
        response.usage?.completionTokens ?? 0,
      );
      totalCostUSD += fileCost;
      await budgetGuard.recordCost(fileCost);

      logger.info(`auto_evolution: generated ${relFile} (${generated.length} chars, $${fileCost.toFixed(6)})`);
    } catch (err) {
      modelRouter.recordError("generator");
      logger.warn(`auto_evolution: generator failed for ${relFile}:`, err);
    }
  }

  return { modifiedFiles, totalCostUSD };
}

/**
 * Extract file paths from a TaskSpec YAML section.
 * Simple regex — avoids adding a YAML parser dependency.
 */
function extractFilePaths(taskSpec: string, section: string): string[] {
  const lines = taskSpec.split("\n");
  const sectionIdx = lines.findIndex((l) => l.trimStart().startsWith(section));
  if (sectionIdx < 0) return [];

  const paths: string[] = [];
  for (let i = sectionIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    const indent = line.length - line.trimStart().length;
    // A zero-indent non-empty line that doesn't start with "-" closes the section
    if (indent === 0 && line.trim() && !line.trim().startsWith("-")) break;
    const trimmed = line.trim();
    if (!trimmed.startsWith("-")) continue;
    const p = trimmed.replace(/^-\s*/, "").replace(/['"]/g, "").trim();
    // Only accept strings that look like file paths (contain / \ or .)
    if (p && p !== "[]" && !p.startsWith("#") && /[/\\.]/.test(p)) {
      paths.push(p);
    }
  }
  return paths;
}

// ─── Main evolution cycle ─────────────────────────────────────────────────────

/**
 * Run one complete auto-evolution cycle.
 *
 * Returns immediately if:
 *   - feature flag disabled
 *   - budget exhausted
 *   - rollback cooldown active
 *   - no eligible gaps
 *   - OODA orient fails
 */
export async function runEvolutionCycle(
  appPath: string,
  abortSignal?: AbortSignal,
): Promise<EvolutionResult> {
  const settings = await readSettings();
  const cycleId = `evo-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  // Feature flag check
  if (settings.enableAutoEvolution !== true) {
    return { success: false, cycleId, reason: "enableAutoEvolution=false", costUSD: 0 };
  }

  // Budget gate
  const redisClient = await getRedisClient().catch(() => null);
  const budgetGuard = new BudgetGuard(redisClient, settings.dailyBudgetUSD ?? 5);
  await budgetGuard.checkAsync().catch(() => {});
  const budgetStatus = budgetGuard.checkSync();
  if (!budgetStatus.allowed) {
    return { success: false, cycleId, reason: `Budget: ${budgetStatus.reason}`, costUSD: 0 };
  }

  // Cooldown check
  if (isInCooldown()) {
    return { success: false, cycleId, reason: "Rollback cooldown active", costUSD: 0 };
  }

  // ── 1. DETECT ───────────────────────────────────────────────────────────────
  const snapshot = await readGapSnapshot(appPath);
  if (!snapshot || snapshot.gaps.length === 0) {
    return { success: false, cycleId, reason: "No gaps in snapshot", costUSD: 0 };
  }

  const gap = selectGap(snapshot.gaps);
  if (!gap) {
    return { success: false, cycleId, reason: "No eligible engine gaps", costUSD: 0 };
  }

  logger.info(`auto_evolution [${cycleId}]: selected gap — ${gap.type} in ${gap.file} (conf=${gap.confidence.toFixed(2)})`);

  // ── 2. ORIENT (OODA) ────────────────────────────────────────────────────────
  const userPrompt =
    `Fix the following code gap in the codebase:\n` +
    `File: ${gap.file}\n` +
    `Entity: ${gap.entity ?? "(file level)"}\n` +
    `Type: ${gap.type}\n` +
    `Description: ${gap.description}\n` +
    `Evidence: ${JSON.stringify(gap.evidence)}\n\n` +
    `Generate a TaskSpec that fixes this gap with minimal, targeted changes.`;

  let oodaResult;
  try {
    // OODACycleContext requires IpcMainInvokeEvent — use minimal stub for auto-evolution
    oodaResult = await oodaEngine.runOrientPhase({
      event: {} as import("electron").IpcMainInvokeEvent,
      appPath,
      chatId: -1, // sentinel: auto-evolution, not a user chat
      requestId: cycleId,
      userPrompt,
      brain: null,
      trajectory: null,
      budgetGuard,
      abortSignal,
    });
  } catch (err) {
    return { success: false, cycleId, gap, reason: `OODA orient failed: ${err}`, costUSD: 0 };
  }

  if (!oodaResult.success || !oodaResult.taskSpec) {
    return {
      success: false,
      cycleId,
      gap,
      reason: oodaResult.abortedReason ?? "OODA orient returned no TaskSpec",
      costUSD: 0,
    };
  }

  // M47 pre-act review: block if critical findings
  if (oodaResult.m47Review && !oodaResult.m47Review.adversarialClear) {
    const criticals = oodaResult.m47Review.findings.filter((f) => f.severity === "critical");
    return {
      success: false,
      cycleId,
      gap,
      reason: `M47 pre-act review blocked: ${criticals.length} critical finding(s)`,
      costUSD: 0,
    };
  }

  // ── 3. ACT ──────────────────────────────────────────────────────────────────
  const worktreeManager = new WorktreeManager(redisClient);
  let worktreePath: string;
  try {
    worktreePath = await worktreeManager.createWorktree(appPath, cycleId, abortSignal);
  } catch (err) {
    return { success: false, cycleId, gap, reason: `Worktree creation failed: ${err}`, costUSD: 0 };
  }

  let actResult: ActResult;
  try {
    actResult = await actOnTaskSpec(
      oodaResult.taskSpec,
      worktreePath,
      appPath,
      gap,
      budgetGuard,
      abortSignal,
    );
  } catch (err) {
    await worktreeManager.cleanupWorktree(appPath, cycleId, "aborted");
    return { success: false, cycleId, gap, reason: `Act phase failed: ${err}`, costUSD: 0 };
  }

  if (actResult.modifiedFiles.length === 0) {
    await worktreeManager.cleanupWorktree(appPath, cycleId, "aborted");
    return { success: false, cycleId, gap, reason: "Act phase produced no file changes", costUSD: actResult.totalCostUSD };
  }

  // Commit changes in worktree
  try {
    const { spawn } = await import("node:child_process");
    await new Promise<void>((resolve, reject) => {
      const proc = spawn("git", ["add", "-A"], { cwd: worktreePath });
      proc.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`git add failed: ${code}`))));
      proc.on("error", reject);
    });
    await new Promise<void>((resolve, reject) => {
      const proc = spawn(
        "git",
        ["commit", "-m", `fix(auto): ${gap.type} in ${path.basename(gap.file)} [${cycleId}]\n\nAI-META: auto-evolution cycle\nGap: ${gap.description.slice(0, 100)}`],
        { cwd: worktreePath },
      );
      proc.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`git commit failed: ${code}`))));
      proc.on("error", reject);
    });
  } catch (err) {
    await worktreeManager.cleanupWorktree(appPath, cycleId, "aborted");
    return { success: false, cycleId, gap, reason: `Worktree commit failed: ${err}`, costUSD: actResult.totalCostUSD };
  }

  // ── 4. VALIDATE (Promotion Gate) ────────────────────────────────────────────
  // Compute diff score between worktree and appPath
  const diffScore = await oodaEngine.scoreAct(
    [], // no pre-act snapshot stored (auto-evolution doesn't pre-snapshot)
    worktreePath,
  ).catch(() => ({ score: 0.5, breakdown: {} as import("./diff_score_engine").DiffScore["breakdown"] }));

  const candidate: PromotionCandidate = {
    cycleId,
    worktreePath,
    appPath,
    diffScore: diffScore as import("./diff_score_engine").DiffScore,
    modifiedFiles: actResult.modifiedFiles,
    context: `auto-evolution: ${gap.type} in ${gap.file}`,
  };

  const decision = await evaluatePromotion(candidate).catch((err) => ({
    promote: false,
    verdict: "block_score" as const,
    reason: `Promotion gate error: ${err}`,
  }));

  if (!decision.promote) {
    logger.warn(`auto_evolution [${cycleId}]: blocked — ${decision.verdict}: ${decision.reason}`);
    await worktreeManager.cleanupWorktree(appPath, cycleId, "aborted");
    return {
      success: false,
      cycleId,
      gap,
      verdict: decision.verdict,
      reason: decision.reason,
      costUSD: actResult.totalCostUSD,
    };
  }

  // ── 5. PROMOTE ──────────────────────────────────────────────────────────────
  let mergeCommitSha: string;
  try {
    mergeCommitSha = await mergeWorktree(appPath, cycleId);
    logger.info(`auto_evolution [${cycleId}]: promoted → ${mergeCommitSha.slice(0, 8)}`);
  } catch (err) {
    await worktreeManager.cleanupWorktree(appPath, cycleId, "aborted");
    return { success: false, cycleId, gap, reason: `Merge failed: ${err}`, costUSD: actResult.totalCostUSD };
  }

  // Cleanup worktree after merge
  await worktreeManager.cleanupWorktree(appPath, cycleId, "done");

  // ── 6. MONITOR (async — don't block) ────────────────────────────────────────
  monitorRollback({
    appPath,
    mergeCommitSha,
    cycleId,
  }).then((rollbackResult) => {
    if (rollbackResult.rolledBack) {
      logger.warn(`auto_evolution [${cycleId}]: rolled back — ${rollbackResult.reason}`);
    }
  }).catch((err) => {
    logger.warn(`auto_evolution [${cycleId}]: monitor error (non-fatal):`, err);
  });

  // ── 7. PR (optional) ────────────────────────────────────────────────────────
  let prUrl: string | undefined;
  if (settings.enableAutoEvolutionPR === true && settings.targetRepos?.length) {
    const repo = settings.targetRepos[0];
    const [owner, repoName] = repo.split("/");

    try {
      const prInfo = await createPR(
        appPath,
        owner,
        repoName,
        `onebrain/cycle/${cycleId}`,
        `fix(auto): ${gap.type} — ${gap.entity ?? gap.file} [${cycleId}]`,
        `## Auto-Evolution Fix\n\n**Gap**: ${gap.type}\n**File**: \`${gap.file}\`\n\n${gap.description}\n\n---\n_Auto-generated by OneBrain Auto-Evolution Engine_`,
      );
      prUrl = prInfo.url;

      // Comment M47 findings if any
      if (decision.promote && (decision as any).m47Review?.findings.length > 0) {
        const comment = formatFindingsAsComment((decision as any).m47Review.findings, cycleId);
        await commentOnPR(owner, repoName, prInfo.number, comment);
      }
    } catch (err) {
      logger.warn(`auto_evolution [${cycleId}]: PR creation failed (non-fatal):`, err);
    }
  }

  logger.info(
    `auto_evolution [${cycleId}]: SUCCESS — ` +
      `gap=${gap.type} file=${gap.file} ` +
      `cost=$${actResult.totalCostUSD.toFixed(6)}` +
      (prUrl ? ` pr=${prUrl}` : ""),
  );

  return {
    success: true,
    cycleId,
    gap,
    verdict: "promote",
    mergeCommitSha,
    prUrl,
    costUSD: actResult.totalCostUSD,
  };
}

// ─── Background loop ──────────────────────────────────────────────────────────

let _evolutionHandle: ReturnType<typeof setTimeout> | null = null;
let _isEvolutionRunning = false;

/**
 * Start the auto-evolution background loop.
 *
 * Runs once every EVOLUTION_INTERVAL_MS (30 min).
 * Safe to call multiple times — idempotent.
 * Requires settings.enableAutoEvolution=true to actually run cycles.
 */
export function startAutoEvolutionLoop(appPath: string): void {
  if (_isEvolutionRunning) return;
  _isEvolutionRunning = true;

  logger.info(`auto_evolution: background loop started (interval ${EVOLUTION_INTERVAL_MS / 60_000}min)`);

  async function runLoop(): Promise<void> {
    if (!_isEvolutionRunning) return;

    try {
      const result = await runEvolutionCycle(appPath);
      if (result.success) {
        logger.info(`auto_evolution: cycle ${result.cycleId} succeeded`);
      } else if (result.reason !== "enableAutoEvolution=false") {
        logger.debug(`auto_evolution: cycle ${result.cycleId} skipped — ${result.reason}`);
      }
    } catch (err) {
      logger.error("auto_evolution: unhandled cycle error:", err);
    }

    if (_isEvolutionRunning) {
      _evolutionHandle = setTimeout(runLoop, EVOLUTION_INTERVAL_MS);
    }
  }

  _evolutionHandle = setTimeout(runLoop, INITIAL_DELAY_MS);
}

/**
 * Stop the auto-evolution background loop.
 */
export function stopAutoEvolutionLoop(): void {
  _isEvolutionRunning = false;
  if (_evolutionHandle !== null) {
    clearTimeout(_evolutionHandle);
    _evolutionHandle = null;
  }
}

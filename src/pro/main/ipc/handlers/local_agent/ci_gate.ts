/**
 * ci_gate.ts — CI Validation Gate (Sprint 9C / M47 conf=0.96)
 *
 * Replaces local `npm test` in Promotion Gate when GitHub Actions is available.
 * Push → wait for CI → read result via check-runs API.
 * Fallback: if .github/workflows/ not present, runs tests locally.
 *
 * M47 corrections applied:
 *   1. Workflow injection is opt-in (user must explicitly enable).
 *   2. All git/gh commands use spawn with argument arrays.
 */

import log from "electron-log";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { waitForCI, type CIResult } from "./github_manager";

const logger = log.scope("ci_gate");

// ─── Types ────────────────────────────────────────────────────────────────────

export interface CIGateResult {
  /** Whether validation passed. */
  passed: boolean;
  /** "github_actions" or "local" */
  method: "github_actions" | "local";
  /** CI details (only for github_actions). */
  ciResult?: CIResult;
  /** Error message if failed. */
  error?: string;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function spawnCmd(
  cmd: string,
  args: string[],
  cwd?: string,
  timeoutMs = 30_000,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { cwd, timeout: timeoutMs });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (d: Buffer) => { stdout += d.toString(); });
    proc.stderr.on("data", (d: Buffer) => { stderr += d.toString(); });
    proc.on("close", (code) => {
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(`${cmd} failed: ${stderr.trim()}`));
    });
    proc.on("error", reject);
  });
}

function hasGitHubWorkflows(repoDir: string): boolean {
  const workflowDir = path.join(repoDir, ".github", "workflows");
  if (!fs.existsSync(workflowDir)) return false;
  const files = fs.readdirSync(workflowDir).filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"));
  return files.length > 0;
}

function runLocalTests(cwd: string): Promise<boolean> {
  return new Promise((resolve) => {
    const proc = spawn("npm", ["test"], {
      cwd,
      timeout: 120_000,
      env: { ...process.env, CI: "true" },
    });
    proc.on("close", (code) => resolve(code === 0));
    proc.on("error", () => resolve(false));
  });
}

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * Validates code via GitHub Actions CI or local tests.
 *
 * Strategy:
 *   1. If repo has .github/workflows/ → push and wait for CI
 *   2. Else → run npm test locally
 *
 * @param repoDir Path to the repository
 * @param owner GitHub owner (for API calls)
 * @param repo GitHub repo name
 * @param branch Branch to validate (must be pushed)
 */
export async function validate(
  repoDir: string,
  owner?: string,
  repo?: string,
  branch?: string,
): Promise<CIGateResult> {
  // Check if GitHub Actions is available
  if (hasGitHubWorkflows(repoDir) && owner && repo && branch) {
    logger.info(`ci_gate: using GitHub Actions for ${owner}/${repo}`);

    try {
      // Get the latest commit SHA on the branch
      const sha = await spawnCmd("git", ["rev-parse", "HEAD"], repoDir);

      // Wait for CI
      const ciResult = await waitForCI(owner, repo, sha);

      logger.info(
        `ci_gate: GitHub Actions result — ${ciResult.conclusion} ` +
          `(${ciResult.checkRuns.length} checks)`,
      );

      return {
        passed: ciResult.passed,
        method: "github_actions",
        ciResult,
      };
    } catch (err) {
      logger.warn(`ci_gate: GitHub Actions failed, falling back to local:`, err);
      // Fall through to local tests
    }
  }

  // Fallback: local tests
  logger.info(`ci_gate: using local tests for ${repoDir}`);
  const passed = await runLocalTests(repoDir);

  return {
    passed,
    method: "local",
    error: passed ? undefined : "npm test failed locally",
  };
}

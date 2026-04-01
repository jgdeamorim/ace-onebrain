/**
 * github_manager.ts — GitHub Integration Manager (Sprint 9C / M47 conf=0.96)
 *
 * Manages multiple GitHub repositories via `gh` CLI.
 * Used by OneBrain to create PRs, run CI, import security alerts, and
 * manage branches across target projects.
 *
 * M47 corrections applied:
 *   1. CRITICAL: All commands use child_process.spawn with argument arrays.
 *      String interpolation in shell commands is BANNED (shell injection risk).
 *   2. Workflow injection is opt-in only (user must explicitly enable).
 *   3. `gh` CLI preferred over octokit SDK for Electron safety.
 */

import log from "electron-log";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Gap } from "./gap_detector";

const logger = log.scope("github_manager");

// ─── Constants ────────────────────────────────────────────────────────────────

/** Default timeout for gh CLI commands (ms). */
const GH_TIMEOUT_MS = 30_000;

/** CI polling interval (ms). */
const CI_POLL_INTERVAL_MS = 15_000;

/** CI polling max wait (ms). */
const CI_MAX_WAIT_MS = 10 * 60_000; // 10 min

// ─── Types ────────────────────────────────────────────────────────────────────

export interface PRInfo {
  number: number;
  url: string;
  title: string;
  state: string;
}

export interface CIResult {
  passed: boolean;
  conclusion: string;
  checkRuns: Array<{
    name: string;
    conclusion: string;
    status: string;
  }>;
}

export interface SecurityAlert {
  id: number;
  severity: string;
  summary: string;
  package?: string;
  vulnerableRange?: string;
  fixedIn?: string;
}

// ─── Spawn helper (SAFE — no shell injection) ────────────────────────────────

/**
 * Executes a command with spawn using argument arrays.
 * M47 CRITICAL: Never use execSync or template string interpolation for commands.
 */
function spawnCmd(
  cmd: string,
  args: string[],
  cwd?: string,
  timeoutMs = GH_TIMEOUT_MS,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, {
      cwd,
      timeout: timeoutMs,
      env: { ...process.env, GH_PROMPT_DISABLED: "1" },
    });

    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (d: Buffer) => { stdout += d.toString(); });
    proc.stderr.on("data", (d: Buffer) => { stderr += d.toString(); });

    proc.on("close", (code) => {
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(`${cmd} ${args[0]} failed (code ${code}): ${stderr.trim()}`));
    });

    proc.on("error", (err) => reject(err));
  });
}

// ─── Repository operations ───────────────────────────────────────────────────

/**
 * Clones a repo if not present, pulls if already cloned.
 */
export async function cloneOrPull(
  owner: string,
  repo: string,
  targetDir: string,
): Promise<string> {
  const repoDir = path.join(targetDir, repo);

  if (fs.existsSync(path.join(repoDir, ".git"))) {
    await spawnCmd("git", ["pull", "--ff-only"], repoDir);
    logger.info(`github_manager: pulled ${owner}/${repo}`);
    return repoDir;
  }

  fs.mkdirSync(targetDir, { recursive: true });
  await spawnCmd(
    "gh",
    ["repo", "clone", `${owner}/${repo}`, repoDir],
    targetDir,
    60_000,
  );
  logger.info(`github_manager: cloned ${owner}/${repo} → ${repoDir}`);
  return repoDir;
}

// ─── Branch operations ───────────────────────────────────────────────────────

export async function createBranch(
  repoDir: string,
  branchName: string,
): Promise<void> {
  await spawnCmd("git", ["checkout", "-b", branchName], repoDir);
  logger.debug(`github_manager: created branch ${branchName}`);
}

export async function pushBranch(
  repoDir: string,
  remote: string,
  branch: string,
): Promise<void> {
  await spawnCmd("git", ["push", "-u", remote, branch], repoDir);
  logger.debug(`github_manager: pushed ${branch} to ${remote}`);
}

// ─── PR operations ───────────────────────────────────────────────────────────

/**
 * Creates a PR via gh CLI.
 */
export async function createPR(
  owner: string,
  repo: string,
  title: string,
  body: string,
  branch: string,
  baseBranch = "main",
  repoDir?: string,
): Promise<PRInfo> {
  const args = [
    "pr", "create",
    "--repo", `${owner}/${repo}`,
    "--title", title,
    "--body", body,
    "--base", baseBranch,
    "--head", branch,
  ];

  const result = await spawnCmd("gh", args, repoDir);

  // gh pr create returns the PR URL
  const urlMatch = result.match(/https:\/\/github\.com\/[^\s]+/);
  const prUrl = urlMatch ? urlMatch[0] : result;
  const numberMatch = prUrl.match(/\/pull\/(\d+)/);
  const prNumber = numberMatch ? parseInt(numberMatch[1], 10) : 0;

  logger.info(`github_manager: created PR #${prNumber} — ${prUrl}`);

  return {
    number: prNumber,
    url: prUrl,
    title,
    state: "open",
  };
}

/**
 * Comments on a PR (used for posting M47 findings).
 */
export async function commentOnPR(
  owner: string,
  repo: string,
  prNumber: number,
  comment: string,
): Promise<void> {
  await spawnCmd("gh", [
    "pr", "comment",
    String(prNumber),
    "--repo", `${owner}/${repo}`,
    "--body", comment,
  ]);
  logger.debug(`github_manager: commented on ${owner}/${repo}#${prNumber}`);
}

/**
 * Merges a PR via gh CLI.
 */
export async function mergePR(
  owner: string,
  repo: string,
  prNumber: number,
  method: "squash" | "merge" | "rebase" = "squash",
): Promise<void> {
  await spawnCmd("gh", [
    "pr", "merge",
    String(prNumber),
    "--repo", `${owner}/${repo}`,
    `--${method}`,
    "--delete-branch",
  ]);
  logger.info(`github_manager: merged PR #${prNumber} (${method})`);
}

// ─── CI operations ───────────────────────────────────────────────────────────

/**
 * Waits for CI checks to complete on a commit SHA.
 * Polls check-runs API every 15s for up to 10 minutes.
 */
export async function waitForCI(
  owner: string,
  repo: string,
  sha: string,
  timeoutMs = CI_MAX_WAIT_MS,
): Promise<CIResult> {
  const startTime = Date.now();

  while (Date.now() - startTime < timeoutMs) {
    try {
      const result = await spawnCmd("gh", [
        "api",
        `repos/${owner}/${repo}/commits/${sha}/check-runs`,
        "--jq", ".check_runs | map({name, conclusion, status})",
      ]);

      const checkRuns = JSON.parse(result || "[]") as Array<{
        name: string;
        conclusion: string | null;
        status: string;
      }>;

      // All checks must be completed
      const allCompleted = checkRuns.length > 0 &&
        checkRuns.every((c) => c.status === "completed");

      if (allCompleted) {
        const allPassed = checkRuns.every(
          (c) => c.conclusion === "success" || c.conclusion === "skipped",
        );

        return {
          passed: allPassed,
          conclusion: allPassed ? "success" : "failure",
          checkRuns: checkRuns.map((c) => ({
            name: c.name,
            conclusion: c.conclusion ?? "unknown",
            status: c.status,
          })),
        };
      }
    } catch (err) {
      logger.warn(`github_manager: CI poll error:`, err);
    }

    // Wait before next poll
    await new Promise((r) => setTimeout(r, CI_POLL_INTERVAL_MS));
  }

  // Timeout
  return {
    passed: false,
    conclusion: "timeout",
    checkRuns: [],
  };
}

// ─── Security alerts → Gap[] ─────────────────────────────────────────────────

/**
 * Imports Dependabot security alerts as Gap[] for the gap_detector.
 */
export async function importSecurityAlerts(
  owner: string,
  repo: string,
): Promise<Gap[]> {
  const gaps: Gap[] = [];

  try {
    // Dependabot alerts
    const alertsRaw = await spawnCmd("gh", [
      "api",
      `repos/${owner}/${repo}/dependabot/alerts`,
      "--jq", `[.[] | select(.state == "open") | {
        number: .number,
        severity: .security_advisory.severity,
        summary: .security_advisory.summary,
        package: .security_vulnerability.package.name,
        vulnerable_range: .security_vulnerability.vulnerable_version_range,
        fixed_in: .security_vulnerability.first_patched_version.identifier
      }]`,
    ]).catch(() => "[]");

    const alerts = JSON.parse(alertsRaw || "[]") as Array<{
      number: number;
      severity: string;
      summary: string;
      package: string;
      vulnerable_range: string;
      fixed_in: string | null;
    }>;

    for (const alert of alerts) {
      gaps.push({
        id: `gh-dependabot-${owner}-${repo}-${alert.number}`,
        file: "package.json",
        entity: alert.package,
        type: "security",
        description:
          `[Dependabot] ${alert.summary} — ${alert.package} ${alert.vulnerable_range}` +
          (alert.fixed_in ? ` (fix: ${alert.fixed_in})` : ""),
        confidence: alert.severity === "critical" ? 0.95
          : alert.severity === "high" ? 0.85
          : alert.severity === "medium" ? 0.70
          : 0.50,
        evidence: { runtime: `dependabot alert #${alert.number}` },
        headSha: "external",
        detectedAt: new Date().toISOString(),
      });
    }
  } catch (err) {
    logger.warn(`github_manager: failed to import security alerts:`, err);
  }

  logger.info(
    `github_manager: imported ${gaps.length} security alert(s) from ${owner}/${repo}`,
  );
  return gaps;
}

// ─── Finding → PR comment formatter ─────────────────────────────────────────

/**
 * Formats M47 findings as a GitHub PR comment (markdown).
 */
export function formatFindingsAsComment(
  findings: Array<{
    severity: string;
    title: string;
    description: string;
    suggestion: string;
    file?: string;
  }>,
  cycleId: string,
): string {
  if (findings.length === 0) {
    return `## M47 Adversarial Review — Cycle \`${cycleId}\`\n\n✅ No issues found.\n\n---\n_Generated by OneBrain M47 Reviewer_`;
  }

  const severityIcon: Record<string, string> = {
    critical: "🔴",
    high: "🟠",
    medium: "🟡",
    low: "🔵",
    info: "⚪",
  };

  let comment = `## M47 Adversarial Review — Cycle \`${cycleId}\`\n\n`;
  comment += `**${findings.length} finding(s)**\n\n`;

  for (const f of findings) {
    const icon = severityIcon[f.severity] ?? "⚪";
    comment += `### ${icon} [${f.severity.toUpperCase()}] ${f.title}\n\n`;
    if (f.file) comment += `📁 \`${f.file}\`\n\n`;
    comment += `${f.description}\n\n`;
    comment += `**Suggestion:** ${f.suggestion}\n\n---\n\n`;
  }

  comment += `_Generated by OneBrain M47 Reviewer_`;
  return comment;
}

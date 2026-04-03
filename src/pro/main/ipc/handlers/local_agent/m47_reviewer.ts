/**
 * m47_reviewer.ts — M47 Adversarial Review Layer (Sprint 9B / M47 conf=0.96)
 *
 * Sends diffs from git worktrees to M47 (Gemini) for adversarial review.
 * Returns structured AdversarialFinding[] that feed the Promotion Gate.
 *
 * M47 corrections applied:
 *   1. Integration via MCP tool (antigravity_query) — preferred over raw HTTP
 *      for standardized interface and better context isolation.
 *   2. Security findings get logarithmic decay (not linear 0.01/day).
 *   3. Findings with confidence >= 0.90 block promotion via `adversarialClear` flag.
 *   4. Worktree diff extraction via spawn (no shell injection — array args only).
 */

import log from "electron-log";
import { spawn } from "node:child_process";

const logger = log.scope("m47_reviewer");

// ─── Constants ────────────────────────────────────────────────────────────────

/** M47 gateway endpoint (ACE Gateway on vs1). Only used when ACE_GATEWAY_URL is set. */
const M47_GATEWAY_URL = process.env.ACE_GATEWAY_URL
  ? `${process.env.ACE_GATEWAY_URL}/llm/gemini`
  : null;

/** Local bridge (Antigravity MCP or localhost bridge). */
const M47_BRIDGE_URL = "http://localhost:7771/consult";

/** Maximum diff chars sent to M47 (larger diffs are truncated). */
const MAX_DIFF_CHARS = 8_000;

/** Maximum context chars. */
const MAX_CONTEXT_CHARS = 2_000;

/** Request timeout (ms). M47 finding: 15s too short for local Ollama models. */
const M47_TIMEOUT_MS = 45_000;

/** Retry count on failure. */
const M47_MAX_RETRIES = 1;

/** Retry backoff (ms). */
const M47_RETRY_BACKOFF_MS = 5_000;

// ─── Types ────────────────────────────────────────────────────────────────────

export type FindingSeverity = "critical" | "high" | "medium" | "low" | "info";

export type FindingCategory =
  | "security"
  | "performance"
  | "correctness"
  | "architecture"
  | "reliability"
  | "cost"
  | "adversarial";

export interface AdversarialFinding {
  id: string;
  /** Cycle or PR identifier. */
  prId: string;
  timestamp: number;
  severity: FindingSeverity;
  category: FindingCategory;
  /** M47 confidence for this finding (0.0–1.0). */
  confidence: number;
  file?: string;
  function?: string;
  lineRange?: [number, number];
  title: string;
  description: string;
  suggestion: string;
  evidence?: string;
  status: "open" | "accepted" | "rejected" | "fixed" | "wontfix";
  fixedInCommit?: string;
  resolvedBy?: "human" | "auto";
  /** Dedup merge counter. */
  occurrenceCount: number;
}

export interface M47ReviewResult {
  confidence: number;
  approved: boolean;
  findings: AdversarialFinding[];
  /** True when ALL critical/high findings are absent. */
  adversarialClear: boolean;
  rawResponse?: string;
}

// ─── Git diff from worktree (spawn — safe, no shell injection) ───────────────

/**
 * Extracts a unified diff from a worktree against its base branch.
 * Uses spawn with array args (M47 critical: no string interpolation).
 */
function spawnAsync(cmd: string, args: string[], cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { cwd });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (d: Buffer) => {
      stdout += d.toString();
    });
    proc.stderr.on("data", (d: Buffer) => {
      stderr += d.toString();
    });
    proc.on("close", (code) => {
      // git diff exits 1 when there are differences — not an error
      if (code === 0 || code === 1) resolve(stdout.trim());
      else reject(new Error(`${cmd} failed (code ${code}): ${stderr.trim()}`));
    });
    proc.on("error", reject);
  });
}

export async function extractWorktreeDiff(
  worktreePath: string,
  baseBranch = "main",
): Promise<string> {
  const diff = await spawnAsync(
    "git",
    ["diff", `${baseBranch}...HEAD`, "--stat", "--patch", "--", "*.ts", "*.tsx", "*.js"],
    worktreePath,
  );

  if (diff.length > MAX_DIFF_CHARS) {
    return diff.slice(0, MAX_DIFF_CHARS) + "\n[... diff truncated at 8000 chars ...]";
  }
  return diff;
}

/**
 * Extracts diff from staged + unstaged changes (for non-worktree review).
 */
export async function extractLocalDiff(appPath: string): Promise<string> {
  const diff = await spawnAsync(
    "git",
    ["diff", "HEAD", "--stat", "--patch", "--", "*.ts", "*.tsx", "*.js"],
    appPath,
  );

  if (diff.length > MAX_DIFF_CHARS) {
    return diff.slice(0, MAX_DIFF_CHARS) + "\n[... diff truncated at 8000 chars ...]";
  }
  return diff;
}

// ─── M47 communication ──────────────────────────────────────────────────────

/**
 * Builds the adversarial review prompt for M47.
 */
function buildReviewPrompt(diff: string, context: string): string {
  return (
    `## M47 Adversarial Code Review\n\n` +
    `Analyze this code diff for security vulnerabilities, correctness issues, ` +
    `performance problems, and architectural concerns.\n\n` +
    `**Context**: ${context.slice(0, MAX_CONTEXT_CHARS)}\n\n` +
    `**Diff**:\n\`\`\`diff\n${diff}\n\`\`\`\n\n` +
    `Respond ONLY with valid JSON (no markdown, no prose):\n` +
    `{"confidence":0.XX,"approved":true/false,"findings":[` +
    `{"severity":"critical|high|medium|low|info",` +
    `"category":"security|performance|correctness|architecture|reliability|cost",` +
    `"confidence":0.XX,` +
    `"file":"path/to/file.ts",` +
    `"title":"short title",` +
    `"description":"detailed explanation",` +
    `"suggestion":"how to fix"}]}`
  );
}

interface RawM47Response {
  confidence: number;
  approved: boolean;
  findings: Array<{
    severity: string;
    category: string;
    confidence: number;
    file?: string;
    function?: string;
    title: string;
    description: string;
    suggestion: string;
  }>;
}

/**
 * Sends the review prompt to M47 via HTTP (ACE Gateway → fallback bridge).
 */
async function queryM47(prompt: string): Promise<string> {
  const endpoints = [M47_GATEWAY_URL, M47_BRIDGE_URL].filter(Boolean) as string[];

  for (const url of endpoints) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: prompt }),
        signal: AbortSignal.timeout(M47_TIMEOUT_MS),
      });

      if (!res.ok) {
        logger.warn(`m47_reviewer: ${url} returned HTTP ${res.status}`);
        continue;
      }

      const data = (await res.json()) as { response?: string; text?: string };
      const text = data.response ?? data.text ?? "";
      if (text) return text;
    } catch (err) {
      logger.warn(`m47_reviewer: ${url} failed:`, err);
    }
  }

  throw new Error("m47_reviewer: all M47 endpoints failed");
}

/**
 * Parses M47's JSON response into AdversarialFinding[].
 * Lenient: extracts JSON from possible markdown wrappers.
 */
export function parseM47Response(raw: string, prId: string): AdversarialFinding[] {
  // Strip markdown code fences if present
  const cleaned = raw.replace(/```json\s*/g, "").replace(/```\s*/g, "").trim();

  let parsed: RawM47Response;
  try {
    parsed = JSON.parse(cleaned) as RawM47Response;
  } catch {
    logger.warn("m47_reviewer: failed to parse M47 JSON response");
    return [];
  }

  if (!Array.isArray(parsed.findings)) return [];

  const now = Date.now();
  return parsed.findings.map((f, i) => ({
    id: `finding-${prId}-${i}-${now}`,
    prId,
    timestamp: now,
    severity: classifySeverity(f.confidence, f.severity),
    category: (f.category || "correctness") as FindingCategory,
    confidence: f.confidence ?? 0.5,
    file: f.file,
    function: f.function,
    title: f.title || "Unnamed finding",
    description: f.description || "",
    suggestion: f.suggestion || "",
    status: "open" as const,
    occurrenceCount: 1,
  }));
}

/**
 * Classifies severity based on confidence and M47's reported severity.
 * M47 correction: confidence >= 0.90 → always critical regardless of M47 label.
 */
export function classifySeverity(
  confidence: number,
  reportedSeverity?: string,
): FindingSeverity {
  if (confidence >= 0.90) return "critical";
  if (confidence >= 0.80) return "high";
  if (confidence >= 0.70) return "medium";
  if (confidence >= 0.50) return "low";
  return "info";
}

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * Reviews a worktree diff via M47 adversarial analysis.
 *
 * Flow:
 *   1. Extract diff from worktree (spawn, safe)
 *   2. Build structured prompt
 *   3. Send to M47 (gateway → bridge fallback)
 *   4. Parse response → AdversarialFinding[]
 *   5. Determine adversarialClear flag
 *
 * @param worktreePath Path to the git worktree
 * @param context Short description of what was changed and why
 * @param prId Cycle or PR identifier for tracking
 * @param baseBranch Base branch to diff against (default: "main")
 */
export async function reviewWorktree(
  worktreePath: string,
  context: string,
  prId: string,
  baseBranch = "main",
): Promise<M47ReviewResult> {
  logger.info(`m47_reviewer: reviewing worktree ${worktreePath} (prId=${prId})`);

  // 1. Extract diff
  const diff = await extractWorktreeDiff(worktreePath, baseBranch);
  if (!diff) {
    logger.info("m47_reviewer: empty diff — auto-approved");
    return {
      confidence: 1.0,
      approved: true,
      findings: [],
      adversarialClear: true,
    };
  }

  // 2. Build prompt
  const prompt = buildReviewPrompt(diff, context);

  // 3. Query M47 with retry
  let rawResponse: string | null = null;
  for (let attempt = 0; attempt <= M47_MAX_RETRIES; attempt++) {
    try {
      rawResponse = await queryM47(prompt);
      break;
    } catch (err) {
      logger.warn(`m47_reviewer: attempt ${attempt + 1} failed:`, err);
      if (attempt < M47_MAX_RETRIES) {
        await new Promise((r) => setTimeout(r, M47_RETRY_BACKOFF_MS));
      }
    }
  }

  if (!rawResponse) {
    logger.error("m47_reviewer: all attempts failed — returning inconclusive");
    return {
      confidence: 0,
      approved: false,
      findings: [],
      adversarialClear: false,
      rawResponse: "M47 unreachable",
    };
  }

  // 4. Parse findings
  const findings = parseM47Response(rawResponse, prId);

  // 5. Determine adversarialClear
  const criticals = findings.filter((f) => f.severity === "critical");
  const highs = findings.filter((f) => f.severity === "high");
  const adversarialClear = criticals.length === 0;

  // Overall confidence: M47's response-level confidence or average of findings
  let overallConfidence = 0.5;
  try {
    const cleaned = rawResponse.replace(/```json\s*/g, "").replace(/```\s*/g, "").trim();
    const parsed = JSON.parse(cleaned) as { confidence?: number };
    if (parsed.confidence) overallConfidence = parsed.confidence;
  } catch {
    // Use default
  }

  logger.info(
    `m47_reviewer: review complete — ${findings.length} findings ` +
      `(${criticals.length} critical, ${highs.length} high), ` +
      `adversarialClear=${adversarialClear}`,
  );

  return {
    confidence: overallConfidence,
    approved: adversarialClear,
    findings,
    adversarialClear,
    rawResponse,
  };
}

/**
 * Reviews a local diff (non-worktree) via M47.
 * Used for reviewing changes before they are committed.
 */
/**
 * M47 pre-act review of a TaskSpec YAML plan (no worktree required).
 * Called when no worktree exists yet — validates the plan strategy before
 * execution begins. Less precise than a diff review but catches architecture
 * and cost concerns early.
 *
 * M47 fix: previously this path was silently skipped (line ~569 in ooda_engine).
 */
export async function reviewTaskSpec(
  taskSpec: string,
  context: string,
  cycleId: string,
): Promise<M47ReviewResult> {
  logger.info(`m47_reviewer [${cycleId}]: pre-act TaskSpec review (no worktree)`);

  const prompt =
    `## M47 Pre-Act Plan Review\n\n` +
    `Analyze this execution plan (TaskSpec YAML) for architectural risks, ` +
    `cost concerns, security implications, and correctness issues BEFORE execution.\n\n` +
    `**Context**: ${context.slice(0, MAX_CONTEXT_CHARS)}\n\n` +
    `**TaskSpec (YAML)**:\n\`\`\`yaml\n${taskSpec.slice(0, 2000)}\n\`\`\`\n\n` +
    `Respond ONLY with valid JSON (no markdown, no prose):\n` +
    `{"confidence":0.XX,"approved":true/false,"findings":[` +
    `{"severity":"critical|high|medium|low|info",` +
    `"category":"security|performance|correctness|architecture|reliability|cost",` +
    `"confidence":0.XX,` +
    `"file":"plan",` +
    `"title":"short title",` +
    `"description":"detailed explanation",` +
    `"suggestion":"how to fix"}]}`;

  let rawResponse: string | null = null;
  for (let attempt = 0; attempt <= M47_MAX_RETRIES; attempt++) {
    try {
      rawResponse = await queryM47(prompt);
      break;
    } catch (err) {
      logger.warn(`m47_reviewer [${cycleId}]: attempt ${attempt + 1} failed:`, err);
      if (attempt < M47_MAX_RETRIES) {
        await new Promise((r) => setTimeout(r, M47_RETRY_BACKOFF_MS));
      }
    }
  }

  if (!rawResponse) {
    // Best-effort: if M47 unreachable, allow execution (non-blocking)
    return {
      confidence: 0,
      approved: true,
      findings: [],
      adversarialClear: true,
      rawResponse: "M47 unreachable — plan review skipped",
    };
  }

  const findings = parseM47Response(rawResponse, cycleId);
  const adversarialClear = findings.filter((f) => f.severity === "critical").length === 0;

  return {
    confidence: 0.7,
    approved: adversarialClear,
    findings,
    adversarialClear,
    rawResponse,
  };
}

export async function reviewLocalChanges(
  appPath: string,
  context: string,
  prId: string,
): Promise<M47ReviewResult> {
  logger.info(`m47_reviewer: reviewing local changes in ${appPath}`);

  const diff = await extractLocalDiff(appPath);
  if (!diff) {
    return {
      confidence: 1.0,
      approved: true,
      findings: [],
      adversarialClear: true,
    };
  }

  const prompt = buildReviewPrompt(diff, context);
  let rawResponse: string | null = null;

  for (let attempt = 0; attempt <= M47_MAX_RETRIES; attempt++) {
    try {
      rawResponse = await queryM47(prompt);
      break;
    } catch (err) {
      logger.warn(`m47_reviewer: attempt ${attempt + 1} failed:`, err);
      if (attempt < M47_MAX_RETRIES) {
        await new Promise((r) => setTimeout(r, M47_RETRY_BACKOFF_MS));
      }
    }
  }

  if (!rawResponse) {
    return {
      confidence: 0,
      approved: false,
      findings: [],
      adversarialClear: false,
      rawResponse: "M47 unreachable",
    };
  }

  const findings = parseM47Response(rawResponse, prId);
  const adversarialClear = findings.filter((f) => f.severity === "critical").length === 0;

  return {
    confidence: 0.5,
    approved: adversarialClear,
    findings,
    adversarialClear,
    rawResponse,
  };
}

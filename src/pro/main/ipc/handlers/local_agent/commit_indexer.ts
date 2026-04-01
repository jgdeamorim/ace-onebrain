/**
 * commit_indexer.ts — Commit Graph Retrieval (Sprint 6)
 *
 * Pipeline: git log → filter (diff <= 200 lines, non-empty message) →
 *           generateText for intent/logic_summary → embed → Qdrant upsert.
 *
 * Collections:
 *   onebrain_commits      — CommitRecord + CommitBelief, vector = intent embedding
 *   onebrain_commit_edges — {fromId, toId, weight, coOccurrenceCount}, payload-only
 *
 * Qdrant accessed via HTTP REST (no SDK) — same pattern as langfuse_client.
 * Embeddings via AI SDK embed() with text-embedding-3-small (OpenAI).
 *
 * M47 constraints:
 *  - Only commits with diffLineCount <= MAX_DIFF_LINES are indexed (accuracy ~60-70%).
 *  - Empty-message commits are skipped.
 *  - Already-indexed commits are skipped (idempotent).
 *  - Qdrant IDs: first 8 hex chars of SHA → unsigned int32 (Qdrant-compatible).
 */

import log from "electron-log";
import { generateText } from "ai";
import { execSync } from "node:child_process";
import { getModelClient } from "@/ipc/utils/get_model_client";
import { readSettings } from "@/main/settings";
import {
  neutralBelief,
  recordCited,
  edgeWeight,
  posteriorEffective,
  passesGate,
  type CommitBelief,
} from "./commit_scorer";

const logger = log.scope("commit_indexer");

// ─── Constants ────────────────────────────────────────────────────────────────

const QDRANT_BASE = "http://127.0.0.1:6333";
const COMMITS_COLLECTION = "onebrain_commits";
const EDGES_COLLECTION = "onebrain_commit_edges";

/** Embedding dimension for text-embedding-3-small. */
const VECTOR_SIZE = 1536;

/** M47: commits with diff > this line count are skipped (accuracy drops to ~35-45%). */
const MAX_DIFF_LINES = 200;

/** How many recent commits to scan per index run. */
const MAX_COMMITS_TO_SCAN = 50;

/** Max chars of diff passed to LLM for intent extraction. */
const MAX_DIFF_FOR_LLM = 3_000;

// ─── Public types ─────────────────────────────────────────────────────────────

export interface CommitRecord {
  commitId: string;
  intent: string;
  logicSummary: string;
  dependencies: string[];
  tags: string[];
  message: string;
  timestamp: number;
  diffLineCount: number;
  belief: CommitBelief;
}

export interface CommitEdge {
  edgeId: string;
  fromId: string;
  toId: string;
  weight: number;
  coOccurrenceCount: number;
  createdAt: number;
}

export interface CommitSearchResult {
  record: CommitRecord;
  cosine: number;
}

// ─── Qdrant HTTP helpers ──────────────────────────────────────────────────────

async function qdrant<T>(
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const res = await fetch(`${QDRANT_BASE}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(5_000),
  });
  if (!res.ok) {
    throw new Error(`Qdrant ${method} ${path} → HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

/**
 * Converts the first 8 hex chars of a git SHA to an unsigned int32.
 * Qdrant point IDs must be unsigned integers or UUIDs.
 */
function shaToId(sha: string): number {
  return parseInt(sha.slice(0, 8), 16);
}

function edgeIdToInt(fromId: string, toId: string): number {
  // XOR of both numeric IDs — deterministic, collision-safe for small graphs
  return (shaToId(fromId) ^ shaToId(toId)) >>> 0;
}

// ─── Collection bootstrap ─────────────────────────────────────────────────────

export async function ensureCollections(): Promise<void> {
  for (const [name, size] of [
    [COMMITS_COLLECTION, VECTOR_SIZE],
    [EDGES_COLLECTION, 1], // edges: payload-only, dummy 1-dim vector
  ] as [string, number][]) {
    try {
      await qdrant("GET", `/collections/${name}`);
    } catch {
      await qdrant("PUT", `/collections/${name}`, {
        vectors: { size, distance: "Cosine" },
      });
      logger.info(`commit_indexer: created collection "${name}"`);
    }
  }
}

// ─── Git helpers ──────────────────────────────────────────────────────────────

interface RawCommit {
  sha: string;
  message: string;
  diffLineCount: number;
  diff: string;
  timestamp: number;
}

function getRecentCommits(appPath: string): RawCommit[] {
  try {
    const out = execSync(
      `git -C "${appPath}" log --format="%H|||%s|||%ct" -n ${MAX_COMMITS_TO_SCAN}`,
      { encoding: "utf-8", timeout: 5_000 },
    ).trim();

    if (!out) return [];

    const results: RawCommit[] = [];

    for (const line of out.split("\n")) {
      const parts = line.split("|||");
      const sha = parts[0]?.trim();
      const message = parts[1]?.trim();
      const ts = parseInt(parts[2]?.trim() ?? "0", 10);

      if (!sha || !message) continue;

      try {
        const statOut = execSync(
          `git -C "${appPath}" diff --shortstat ${sha}^..${sha} 2>/dev/null`,
          { encoding: "utf-8", timeout: 3_000 },
        );

        const nums = (statOut.match(/\d+/g) ?? []).map(Number);
        const diffLineCount = nums.slice(1).reduce((a, b) => a + b, 0);

        if (diffLineCount > MAX_DIFF_LINES) {
          logger.debug(
            `commit_indexer: skip ${sha.slice(0, 8)} — ${diffLineCount} lines (> ${MAX_DIFF_LINES})`,
          );
          continue;
        }

        const diff = execSync(
          `git -C "${appPath}" diff ${sha}^..${sha} -- "*.ts" "*.tsx" "*.js" 2>/dev/null`,
          { encoding: "utf-8", timeout: 5_000 },
        ).slice(0, MAX_DIFF_FOR_LLM);

        results.push({ sha, message, diffLineCount, diff, timestamp: ts * 1000 });
      } catch {
        continue;
      }
    }

    return results;
  } catch (err) {
    logger.warn("commit_indexer: git log failed:", err);
    return [];
  }
}

// ─── LLM intent extraction ────────────────────────────────────────────────────

interface CommitIntent {
  intent: string;
  logicSummary: string;
  dependencies: string[];
  tags: string[];
}

async function extractIntent(commit: RawCommit): Promise<CommitIntent | null> {
  const settings = await readSettings();
  // Use cheapest model for extraction — haiku is sufficient
  const model = { name: "claude-haiku-4-5" as const, provider: "anthropic" as const };

  try {
    const { modelClient } = await getModelClient(model, settings);
    const { text } = await generateText({
      model: modelClient.model,
      system:
        "You are a code analyst. Extract structured intent from a git commit. " +
        "Output ONLY valid JSON — no prose, no markdown fences, no comments.",
      prompt:
        `Commit message: ${commit.message}\n\nDiff (TypeScript/JS only):\n${commit.diff}\n\n` +
        `Output exactly this JSON structure:\n` +
        `{"intent":"one sentence describing what changed","logicSummary":"1-2 sentences on the logic","dependencies":["module or file names changed"],"tags":["one of: feat|fix|refactor|perf|test|docs|infra"]}`,
      maxOutputTokens: 250,
    });

    return JSON.parse(text.replace(/```[a-z]*|```/g, "").trim()) as CommitIntent;
  } catch (err) {
    logger.warn(`commit_indexer: intent extraction failed for ${commit.sha.slice(0, 8)}:`, err);
    return null;
  }
}

// ─── Embedding ────────────────────────────────────────────────────────────────

async function embedCommit(text: string): Promise<number[]> {
  const settings = await readSettings();

  if (!settings.openAiApiKey) {
    // No embedding available — return zero vector (search will rank uniformly)
    logger.debug("commit_indexer: no openAiApiKey — using zero vector");
    return new Array(VECTOR_SIZE).fill(0) as number[];
  }

  try {
    const { embed } = await import("ai");
    const { createOpenAI } = await import("@ai-sdk/openai");
    const openai = createOpenAI({ apiKey: settings.openAiApiKey as string });
    const { embedding } = await embed({
      model: openai.embedding("text-embedding-3-small"),
      value: text,
    });
    return embedding;
  } catch (err) {
    logger.warn("commit_indexer: embed failed:", err);
    return new Array(VECTOR_SIZE).fill(0) as number[];
  }
}

// ─── Index run ────────────────────────────────────────────────────────────────

/**
 * Scans recent git commits and indexes eligible ones into onebrain_commits.
 * Idempotent — already-indexed commits are skipped.
 * Returns the count of newly indexed commits.
 */
export async function indexRecentCommits(appPath: string): Promise<number> {
  await ensureCollections();

  const commits = getRecentCommits(appPath);
  if (commits.length === 0) return 0;

  let indexed = 0;

  for (const commit of commits) {
    const pointId = shaToId(commit.sha);

    try {
      // Idempotency check
      const existing = await qdrant<{ result: { points: unknown[] } }>(
        "POST",
        `/collections/${COMMITS_COLLECTION}/points/scroll`,
        {
          filter: { must: [{ key: "commitId", match: { value: commit.sha } }] },
          limit: 1,
          with_payload: false,
        },
      );
      if (existing.result.points.length > 0) continue;

      const intent = await extractIntent(commit);
      if (!intent) continue;

      const embedInput = `${intent.intent} ${intent.logicSummary} ${intent.dependencies.join(" ")}`;
      const vector = await embedCommit(embedInput);

      const record: CommitRecord = {
        commitId: commit.sha,
        intent: intent.intent,
        logicSummary: intent.logicSummary,
        dependencies: intent.dependencies,
        tags: intent.tags,
        message: commit.message,
        timestamp: commit.timestamp,
        diffLineCount: commit.diffLineCount,
        belief: neutralBelief(commit.sha),
      };

      await qdrant("PUT", `/collections/${COMMITS_COLLECTION}/points`, {
        points: [{ id: pointId, vector, payload: record }],
      });

      indexed++;
      logger.debug(
        `commit_indexer: indexed ${commit.sha.slice(0, 8)} — "${intent.intent}"`,
      );
    } catch (err) {
      logger.warn(`commit_indexer: failed to index ${commit.sha.slice(0, 8)}:`, err);
    }
  }

  logger.info(`commit_indexer: indexed ${indexed}/${commits.length} eligible commit(s)`);
  return indexed;
}

// ─── Search ───────────────────────────────────────────────────────────────────

/**
 * Searches onebrain_commits for commits semantically relevant to `query`.
 *
 * Two-stage retrieval (M47):
 *   Stage 1: Qdrant cosine search with score_threshold >= COSINE_GATE_THRESHOLD
 *   Stage 2: rank results by posteriorEffective (Beta-Bernoulli score)
 */
export async function searchCommits(
  query: string,
  limit = 5,
): Promise<CommitSearchResult[]> {
  try {
    const vector = await embedCommit(query);

    const result = await qdrant<{
      result: Array<{ payload: CommitRecord; score: number }>;
    }>("POST", `/collections/${COMMITS_COLLECTION}/points/search`, {
      vector,
      limit,
      with_payload: true,
      score_threshold: 0.65, // M47 gate: cosine >= 0.65
    });

    const now = Date.now();

    return result.result
      .filter((r) => passesGate(r.score))
      .map((r) => ({
        record: r.payload,
        cosine: r.score,
      }))
      .sort(
        (a, b) =>
          posteriorEffective(b.record.belief, now) -
          posteriorEffective(a.record.belief, now),
      );
  } catch (err) {
    logger.warn("commit_indexer: searchCommits failed:", err);
    return [];
  }
}

// ─── Belief update ────────────────────────────────────────────────────────────

/**
 * Updates the Beta-Bernoulli belief for a commit after it was retrieved_and_cited.
 *
 * M47 rule: only call this when the commit actually entered the LLM context
 * (retrieved_and_cited=true), not just when it appeared in the Qdrant pool.
 */
export async function updateCommitBelief(
  commitId: string,
  diffScore: number,
): Promise<void> {
  try {
    const pointId = shaToId(commitId);

    const result = await qdrant<{
      result: { points: Array<{ id: number; payload: CommitRecord }> };
    }>("POST", `/collections/${COMMITS_COLLECTION}/points/scroll`, {
      filter: { must: [{ key: "commitId", match: { value: commitId } }] },
      limit: 1,
      with_payload: true,
    });

    if (result.result.points.length === 0) return;

    const current = result.result.points[0].payload;
    const updatedBelief = recordCited(current.belief, diffScore);

    await qdrant("POST", `/collections/${COMMITS_COLLECTION}/points/payload`, {
      payload: { belief: updatedBelief },
      points: [pointId],
    });

    logger.debug(
      `commit_indexer: belief updated for ${commitId.slice(0, 8)} ` +
        `(diffScore=${diffScore.toFixed(2)}, ` +
        `α=${updatedBelief.alpha}, β=${updatedBelief.beta})`,
    );
  } catch (err) {
    logger.warn(`commit_indexer: updateCommitBelief failed for ${commitId.slice(0, 8)}:`, err);
  }
}

// ─── Edge management ──────────────────────────────────────────────────────────

/**
 * Upserts a directed edge fromId → toId in onebrain_commit_edges.
 * Increments coOccurrenceCount if the edge already exists.
 */
export async function upsertEdge(
  fromId: string,
  toId: string,
  posteriorEff: number,
  cosine: number,
): Promise<void> {
  try {
    const edgeIntId = edgeIdToInt(fromId, toId);
    const edgeId = `${fromId.slice(0, 8)}-${toId.slice(0, 8)}`;
    const weight = edgeWeight(posteriorEff, cosine);

    const existing = await qdrant<{
      result: { points: Array<{ payload: CommitEdge }> };
    }>("POST", `/collections/${EDGES_COLLECTION}/points/scroll`, {
      filter: { must: [{ key: "edgeId", match: { value: edgeId } }] },
      limit: 1,
      with_payload: true,
    });

    const coOccurrenceCount =
      existing.result.points.length > 0
        ? (existing.result.points[0].payload.coOccurrenceCount ?? 0) + 1
        : 1;

    const edge: CommitEdge = {
      edgeId,
      fromId,
      toId,
      weight,
      coOccurrenceCount,
      createdAt: Date.now(),
    };

    await qdrant("PUT", `/collections/${EDGES_COLLECTION}/points`, {
      points: [{ id: edgeIntId, vector: [0], payload: edge }],
    });
  } catch (err) {
    logger.warn(
      `commit_indexer: upsertEdge failed ${fromId.slice(0, 8)}→${toId.slice(0, 8)}:`,
      err,
    );
  }
}

/**
 * commit_indexer.ts — Commit Graph Retrieval (Sprint 6, M47 fixes applied)
 *
 * Pipeline: git log → filter (diff <= 200 lines, non-empty message) →
 *           generateText for intent/logic_summary → embed → Qdrant upsert.
 *
 * Collections:
 *   onebrain_commits      — CommitRecord + CommitBelief, vector = intent embedding
 *   onebrain_commit_edges — {fromId, toId, weight, coOccurrenceCount}, payload-only
 *
 * M47 fixes (Sprint 6 retrospective, conf=0.92):
 *  FIX-C: Qdrant IDs use UUID strings derived from SHA (not int32 — colisão garantida).
 *  FIX-D: indexRecentCommits moved to background job — NOT called in observe() hot path.
 *         startCommitIndexerBackground() uses setInterval + last_indexed_sha marker.
 *  FIX-B: embedCommit() throws when openAiApiKey absent — no zero vector poisoning.
 *         indexRecentCommits() exits early if embedding unavailable.
 *  FIX-A: CommitContextBudget 800→1500 chars (applied in ooda_engine.ts).
 */

import log from "electron-log";
import { generateText } from "ai";
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { getModelClient } from "@/ipc/utils/get_model_client";
import { readSettings } from "@/main/settings";
import { getOpenAiApiKey } from "@/lib/schemas";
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

/** M47: commits with diff > this line count skipped (accuracy drops to ~35-45%). */
const MAX_DIFF_LINES = 200;

/** How many recent commits to scan per index run. */
const MAX_COMMITS_TO_SCAN = 50;

/** Max chars of diff passed to LLM for intent extraction. */
const MAX_DIFF_FOR_LLM = 3_000;

/** Background indexer interval — 5 minutes. */
const BACKGROUND_INDEX_INTERVAL_MS = 5 * 60_000;

/** State file for last_indexed_sha persistence. */
const INDEXER_STATE_FILE = ".brain/commit_indexer_state.json";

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

// ─── UUID helpers (FIX-C) ─────────────────────────────────────────────────────

/**
 * Converts a 40-char git SHA to a UUID string (RFC 4122 format).
 *
 * FIX-C (M47): replaces shaToId() which used int32 — Birthday Paradox gave
 * 50% collision probability at ~77K commits with XOR of 32-bit values.
 * Qdrant supports UUID strings as point IDs natively.
 */
function shaToUuid(sha: string): string {
  const s = sha.slice(0, 32).toLowerCase();
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20, 32)}`;
}

/**
 * Derives a deterministic UUID for a directed edge fromId → toId.
 * Uses interleaved hex chars from both SHAs — unique per ordered pair.
 */
function edgeToUuid(fromId: string, toId: string): string {
  const a = fromId.slice(0, 16).toLowerCase();
  const b = toId.slice(0, 16).toLowerCase();
  const combined = (a + b).slice(0, 32);
  return `${combined.slice(0, 8)}-${combined.slice(8, 12)}-${combined.slice(12, 16)}-${combined.slice(16, 20)}-${combined.slice(20, 32)}`;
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
      try {
        await qdrant("PUT", `/collections/${name}`, {
          vectors: { size, distance: "Cosine" },
        });
        logger.info(`commit_indexer: created collection "${name}"`);
      } catch (putErr: any) {
        // 409 = collection already exists (race or concurrent creation) — safe to ignore
        if (!String(putErr).includes("409")) throw putErr;
      }
    }
  }
}

// ─── Indexer state (FIX-D) ───────────────────────────────────────────────────

interface IndexerState {
  lastIndexedSha: string | null;
}

function readIndexerState(appPath: string): IndexerState {
  const stateFile = path.join(appPath, INDEXER_STATE_FILE);
  try {
    const raw = fs.readFileSync(stateFile, "utf-8");
    return JSON.parse(raw) as IndexerState;
  } catch {
    return { lastIndexedSha: null };
  }
}

function writeIndexerState(appPath: string, state: IndexerState): void {
  const stateFile = path.join(appPath, INDEXER_STATE_FILE);
  const dir = path.dirname(stateFile);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2), "utf-8");
}

// ─── Git helpers ──────────────────────────────────────────────────────────────

interface RawCommit {
  sha: string;
  message: string;
  diffLineCount: number;
  diff: string;
  timestamp: number;
}

function getCommitsSince(appPath: string, since?: string | null): RawCommit[] {
  try {
    const range = since ? `${since}..HEAD` : `-n ${MAX_COMMITS_TO_SCAN}`;
    const out = execSync(
      `git -C "${appPath}" log --format="%H|||%s|||%ct" ${range}`,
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
  // Try LLM-based extraction first
  try {
    const settings = await readSettings();
    const model = { name: "claude-haiku-4-5" as const, provider: "anthropic" as const };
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
  } catch {
    // Fallback: extract intent from commit message without LLM (daemon mode / missing DB)
    const msg = commit.message;
    const tagMatch = msg.match(/^(feat|fix|refactor|perf|test|docs|chore|infra)[\s(]/);
    const tag = tagMatch ? tagMatch[1] : "unknown";
    const files = commit.diff
      .split("\n")
      .filter((l) => l.startsWith("diff --git"))
      .map((l) => l.replace(/.*b\//, ""));
    return {
      intent: msg.slice(0, 120),
      logicSummary: msg,
      dependencies: files.slice(0, 10),
      tags: [tag],
    };
  }
}

// ─── Embedding (FIX-B) ───────────────────────────────────────────────────────

/**
 * Embeds text using OpenAI text-embedding-3-small.
 *
 * FIX-B (M47): throws EmbeddingUnavailableError when openAiApiKey is absent.
 * Zero vector was "silent system poisoning" — undefined cosine in Qdrant,
 * causing noise scores that degrade retrieval quality.
 */
class EmbeddingUnavailableError extends Error {
  constructor() {
    super("commit_indexer: openAiApiKey required for embedding — indexing skipped");
    this.name = "EmbeddingUnavailableError";
  }
}

async function embedText(text: string): Promise<number[]> {
  const settings = await readSettings();

  const apiKey = getOpenAiApiKey(settings);
  if (!apiKey) {
    throw new EmbeddingUnavailableError();
  }

  const { embed } = await import("ai");
  const { createOpenAI } = await import("@ai-sdk/openai");
  const openai = createOpenAI({ apiKey });
  const { embedding } = await embed({
    model: openai.embedding("text-embedding-3-small"),
    value: text,
  });
  return embedding;
}

// ─── Index run ────────────────────────────────────────────────────────────────

/**
 * Indexes commits into onebrain_commits.
 * Idempotent — already-indexed commits are skipped via commitId payload filter.
 *
 * FIX-B: exits early if openAiApiKey absent (no zero vector pollution).
 * FIX-C: uses shaToUuid() for Qdrant IDs (no int32 collision risk).
 *
 * Called by startCommitIndexerBackground() only — NOT in observe() hot path.
 */
export async function indexRecentCommits(appPath: string): Promise<number> {
  // FIX-B: early exit if embedding unavailable
  const settings = await readSettings();
  if (!getOpenAiApiKey(settings)) {
    logger.debug("commit_indexer: openAiApiKey absent — indexing skipped (no zero vector pollution)");
    return 0;
  }

  await ensureCollections();

  const state = readIndexerState(appPath);
  const commits = getCommitsSince(appPath, state.lastIndexedSha);
  if (commits.length === 0) return 0;

  let indexed = 0;
  let latestSha: string | null = null;

  for (const commit of commits) {
    const pointId = shaToUuid(commit.sha); // FIX-C: UUID string, not int32

    try {
      // Idempotency check via payload filter
      const existing = await qdrant<{ result: { points: unknown[] } }>(
        "POST",
        `/collections/${COMMITS_COLLECTION}/points/scroll`,
        {
          filter: { must: [{ key: "commitId", match: { value: commit.sha } }] },
          limit: 1,
          with_payload: false,
        },
      );
      if (existing.result.points.length > 0) {
        latestSha ??= commit.sha;
        continue;
      }

      const intent = await extractIntent(commit);
      if (!intent) continue;

      const embedInput = `${intent.intent} ${intent.logicSummary} ${intent.dependencies.join(" ")}`;
      let vector: number[];
      try {
        vector = await embedText(embedInput);
      } catch (e) {
        if (e instanceof EmbeddingUnavailableError) return indexed; // abort entire run
        throw e;
      }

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
      latestSha ??= commit.sha;
      logger.debug(
        `commit_indexer: indexed ${commit.sha.slice(0, 8)} — "${intent.intent}"`,
      );
    } catch (err) {
      logger.warn(`commit_indexer: failed to index ${commit.sha.slice(0, 8)}:`, err);
    }
  }

  // Persist last_indexed_sha marker (FIX-D)
  if (latestSha) {
    writeIndexerState(appPath, { lastIndexedSha: latestSha });
  }

  logger.info(`commit_indexer: indexed ${indexed}/${commits.length} eligible commit(s)`);
  return indexed;
}

// ─── Background job (FIX-D) ──────────────────────────────────────────────────

let _backgroundTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Starts the background commit indexer.
 *
 * FIX-D (M47): indexRecentCommits() was called inside observe() — added 2-5s
 * of synchronous git IO latency to every OODA cycle. Moved here as a
 * periodic background job with a last_indexed_sha marker for incremental runs.
 *
 * Uses setTimeout chain (not setInterval) to prevent overlapping runs.
 * Safe to call multiple times — only one timer runs at a time.
 */
export function startCommitIndexerBackground(appPath: string): void {
  if (_backgroundTimer !== null) return; // already running

  const schedule = (): void => {
    _backgroundTimer = setTimeout(() => {
      _backgroundTimer = null;
      indexRecentCommits(appPath)
        .then((n) => {
          if (n > 0) logger.info(`commit_indexer[bg]: ${n} new commit(s) indexed`);
        })
        .catch((err) => logger.warn("commit_indexer[bg]: run failed:", err))
        .finally(() => schedule()); // reschedule after completion
    }, BACKGROUND_INDEX_INTERVAL_MS);
  };

  // Run immediately on first start, then on schedule
  indexRecentCommits(appPath)
    .then((n) => {
      if (n > 0) logger.info(`commit_indexer[bg]: initial run — ${n} commit(s) indexed`);
    })
    .catch((err) => logger.warn("commit_indexer[bg]: initial run failed:", err))
    .finally(() => schedule());

  logger.info(`commit_indexer[bg]: started (interval=${BACKGROUND_INDEX_INTERVAL_MS / 60_000}min)`);
}

export function stopCommitIndexerBackground(): void {
  if (_backgroundTimer !== null) {
    clearTimeout(_backgroundTimer);
    _backgroundTimer = null;
    logger.info("commit_indexer[bg]: stopped");
  }
}

// ─── Search ───────────────────────────────────────────────────────────────────

/**
 * Searches onebrain_commits for commits semantically relevant to `query`.
 *
 * Two-stage retrieval (M47):
 *   Stage 1: Qdrant cosine search with score_threshold >= COSINE_GATE_THRESHOLD
 *   Stage 2: rank results by posteriorEffective (Beta-Bernoulli score)
 *
 * Returns empty array gracefully when Qdrant unavailable or embedding fails.
 */
export async function searchCommits(
  query: string,
  limit = 5,
): Promise<CommitSearchResult[]> {
  try {
    let vector: number[];
    try {
      vector = await embedText(query);
    } catch (e) {
      if (e instanceof EmbeddingUnavailableError) return [];
      throw e;
    }

    const result = await qdrant<{
      result: Array<{ payload: CommitRecord; score: number }>;
    }>("POST", `/collections/${COMMITS_COLLECTION}/points/search`, {
      vector,
      limit,
      with_payload: true,
      score_threshold: 0.65,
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
 * M47: only call when commit entered the LLM context, not just Qdrant retrieval pool.
 */
export async function updateCommitBelief(
  commitId: string,
  diffScore: number,
): Promise<void> {
  try {
    const pointId = shaToUuid(commitId); // FIX-C

    const result = await qdrant<{
      result: { points: Array<{ id: string; payload: CommitRecord }> };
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
        `(diffScore=${diffScore.toFixed(2)}, α=${updatedBelief.alpha}, β=${updatedBelief.beta})`,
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
    const edgeUuid = edgeToUuid(fromId, toId); // FIX-C: UUID string
    const edgeLabel = `${fromId.slice(0, 8)}-${toId.slice(0, 8)}`;
    const weight = edgeWeight(posteriorEff, cosine);

    const existing = await qdrant<{
      result: { points: Array<{ payload: CommitEdge }> };
    }>("POST", `/collections/${EDGES_COLLECTION}/points/scroll`, {
      filter: { must: [{ key: "edgeId", match: { value: edgeLabel } }] },
      limit: 1,
      with_payload: true,
    });

    const coOccurrenceCount =
      existing.result.points.length > 0
        ? (existing.result.points[0].payload.coOccurrenceCount ?? 0) + 1
        : 1;

    const edge: CommitEdge = {
      edgeId: edgeLabel,
      fromId,
      toId,
      weight,
      coOccurrenceCount,
      createdAt: Date.now(),
    };

    await qdrant("PUT", `/collections/${EDGES_COLLECTION}/points`, {
      points: [{ id: edgeUuid, vector: [0], payload: edge }],
    });
  } catch (err) {
    logger.warn(
      `commit_indexer: upsertEdge failed ${fromId.slice(0, 8)}→${toId.slice(0, 8)}:`,
      err,
    );
  }
}

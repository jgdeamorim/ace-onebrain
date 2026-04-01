/**
 * finding_store.ts — Adversarial Finding Persistence (Sprint 9B / M47 conf=0.96)
 *
 * Stores AdversarialFinding[] in Qdrant (semantic search) + Redis (fast cache).
 * Findings feed the gap_detector (recurrence detection) and promotion_gate (blocking).
 *
 * M47 corrections applied:
 *   1. Confidence Decay: security findings use logarithmic curve (persist longer),
 *      other findings use linear 0.01/day.
 *   2. Duplicate detection: cosine similarity >= 0.90 in Qdrant = merge (increment
 *      occurrenceCount). Prevents "finding poisoning" that could blind gap_detector.
 *   3. Namespace separation: simulation vs production findings (KI contamination fix).
 *   4. Embedding of title+description for semantic search (M47 confirmed: vital for
 *      correlation between runtime and static findings).
 */

import log from "electron-log";
import fs from "node:fs";
import path from "node:path";
import { readSettings } from "@/main/settings";
import { getOpenAiApiKey } from "@/lib/schemas";
import { INFRA } from "@/lib/infra_urls";
import type {
  AdversarialFinding,
  FindingSeverity,
} from "./m47_reviewer";

const logger = log.scope("finding_store");

// ─── Constants ────────────────────────────────────────────────────────────────

const QDRANT_BASE = "http://127.0.0.1:6333";
const FINDINGS_COLLECTION = "onebrain_findings";

/** Embedding dimension for text-embedding-3-small. */
const VECTOR_SIZE = 1536;

/** Redis keys. */
const REDIS_FINDINGS_LATEST = "ace:findings:latest";
const REDIS_FINDINGS_STATS = "ace:findings:stats";

/** Maximum findings in Redis latest cache. */
const MAX_LATEST_FINDINGS = 10;

/** Cosine threshold for duplicate detection. */
const DUPLICATE_COSINE_THRESHOLD = 0.90;

/** Linear decay rate per day for non-security findings. */
const LINEAR_DECAY_PER_DAY = 0.01;

/** Logarithmic decay base for security findings (slower). */
const SECURITY_DECAY_HALF_LIFE_DAYS = 90;

const MS_PER_DAY = 86_400_000;

// ─── Types ────────────────────────────────────────────────────────────────────

export type FindingNamespace = "production" | "simulation";

export interface FindingStoreStats {
  total: number;
  open: number;
  criticalOpen: number;
  fixRate: number;
  avgConfidence: number;
}

// ─── Qdrant HTTP helpers ─────────────────────────────────────────────────────

async function qdrant<T>(
  method: string,
  urlPath: string,
  body?: unknown,
): Promise<T> {
  const res = await fetch(`${QDRANT_BASE}${urlPath}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(5_000),
  });
  if (!res.ok) {
    throw new Error(`Qdrant ${method} ${urlPath} → HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

// ─── Collection bootstrap ────────────────────────────────────────────────────

export async function ensureFindingsCollection(): Promise<void> {
  try {
    await qdrant("GET", `/collections/${FINDINGS_COLLECTION}`);
  } catch {
    await qdrant("PUT", `/collections/${FINDINGS_COLLECTION}`, {
      vectors: { size: VECTOR_SIZE, distance: "Cosine" },
    });
    logger.info(`finding_store: created collection "${FINDINGS_COLLECTION}"`);
  }
}

// ─── UUID helper ─────────────────────────────────────────────────────────────

function findingUuid(finding: AdversarialFinding): string {
  // Use the finding id directly if it's UUID-formatted, otherwise hash it
  const { createHash } = require("node:crypto") as typeof import("node:crypto");
  const h = createHash("md5").update(finding.id).digest("hex");
  const s = h.slice(0, 32);
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20, 32)}`;
}

// ─── Embedding ───────────────────────────────────────────────────────────────

async function embedText(text: string): Promise<number[]> {
  const settings = await readSettings();
  const apiKey = getOpenAiApiKey(settings);
  if (!apiKey) {
    throw new Error("finding_store: OpenAI API key required for embedding (Settings → Providers → OpenAI)");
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

// ─── Confidence Decay ────────────────────────────────────────────────────────

/**
 * Applies confidence decay to a finding based on age.
 *
 * M47 correction: security findings use logarithmic curve (half-life 90 days)
 * to persist even after subsequent clean edits. Other findings use linear decay.
 */
export function decayedConfidence(
  originalConfidence: number,
  category: string,
  timestampMs: number,
  nowMs = Date.now(),
): number {
  const daysOld = (nowMs - timestampMs) / MS_PER_DAY;
  if (daysOld <= 0) return originalConfidence;

  if (category === "security") {
    // Logarithmic decay: conf × 2^(-days/halfLife)
    // At 90 days: 50% of original. At 180 days: 25%.
    const factor = Math.pow(2, -daysOld / SECURITY_DECAY_HALF_LIFE_DAYS);
    return originalConfidence * factor;
  }

  // Linear decay for non-security: conf - 0.01/day
  return Math.max(0, originalConfidence - LINEAR_DECAY_PER_DAY * daysOld);
}

// ─── Duplicate detection ─────────────────────────────────────────────────────

/**
 * Checks if a semantically similar finding already exists in Qdrant.
 * Returns the existing finding's point ID if cosine >= 0.90, else null.
 */
async function findDuplicate(
  vector: number[],
  namespace: FindingNamespace,
): Promise<{ pointId: string; existing: AdversarialFinding } | null> {
  try {
    const result = await qdrant<{
      result: Array<{ id: string; payload: AdversarialFinding & { namespace: string }; score: number }>;
    }>("POST", `/collections/${FINDINGS_COLLECTION}/points/search`, {
      vector,
      limit: 1,
      with_payload: true,
      score_threshold: DUPLICATE_COSINE_THRESHOLD,
      filter: {
        must: [{ key: "namespace", match: { value: namespace } }],
      },
    });

    if (result.result.length > 0) {
      const match = result.result[0];
      return { pointId: String(match.id), existing: match.payload };
    }
  } catch (err) {
    logger.warn("finding_store: duplicate check failed:", err);
  }
  return null;
}

// ─── Redis helpers ───────────────────────────────────────────────────────────

async function getRedisClient() {
  try {
    const { createClient } = await import("redis");
    const client = createClient({ url: INFRA.redis.url });
    await client.connect();
    return client;
  } catch {
    return null;
  }
}

async function updateRedisCache(findings: AdversarialFinding[]): Promise<void> {
  const client = await getRedisClient();
  if (!client) return;

  try {
    // Latest findings (top-10 by confidence)
    const sorted = [...findings].sort((a, b) => b.confidence - a.confidence);
    const latest = sorted.slice(0, MAX_LATEST_FINDINGS);
    await client.set(REDIS_FINDINGS_LATEST, JSON.stringify(latest));

    // Stats
    const open = findings.filter((f) => f.status === "open");
    const fixed = findings.filter((f) => f.status === "fixed");
    const stats: FindingStoreStats = {
      total: findings.length,
      open: open.length,
      criticalOpen: open.filter((f) => f.severity === "critical").length,
      fixRate: findings.length > 0 ? fixed.length / findings.length : 0,
      avgConfidence:
        findings.length > 0
          ? findings.reduce((s, f) => s + f.confidence, 0) / findings.length
          : 0,
    };
    await client.set(REDIS_FINDINGS_STATS, JSON.stringify(stats));
  } catch (err) {
    logger.warn("finding_store: Redis cache update failed:", err);
  } finally {
    await client.disconnect().catch(() => {});
  }
}

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * Saves findings to Qdrant with dedup and Redis cache update.
 *
 * - Embeds title+description for semantic search (M47: vital for correlation).
 * - Checks for duplicates (cosine >= 0.90) → merge (increment occurrenceCount).
 * - Separates simulation vs production namespace (M47: KI contamination fix).
 */
export async function saveFindings(
  findings: AdversarialFinding[],
  namespace: FindingNamespace = "production",
): Promise<number> {
  if (findings.length === 0) return 0;

  await ensureFindingsCollection();

  let saved = 0;

  for (const finding of findings) {
    try {
      const embedInput = `${finding.title}: ${finding.description}`;
      const vector = await embedText(embedInput);

      // Dedup: check for existing similar finding
      const dup = await findDuplicate(vector, namespace);

      if (dup) {
        // Merge: increment occurrence count, update timestamp
        const merged = {
          ...dup.existing,
          occurrenceCount: (dup.existing.occurrenceCount ?? 1) + 1,
          timestamp: finding.timestamp,
          // Keep higher confidence
          confidence: Math.max(dup.existing.confidence, finding.confidence),
          // Re-classify severity based on updated confidence
          severity: finding.confidence > dup.existing.confidence
            ? finding.severity
            : dup.existing.severity,
          namespace,
        };

        await qdrant("PUT", `/collections/${FINDINGS_COLLECTION}/points`, {
          points: [{ id: dup.pointId, vector, payload: merged }],
        });

        logger.debug(
          `finding_store: merged duplicate "${finding.title}" (count=${merged.occurrenceCount})`,
        );
        saved++;
        continue;
      }

      // New finding
      const pointId = findingUuid(finding);
      await qdrant("PUT", `/collections/${FINDINGS_COLLECTION}/points`, {
        points: [
          {
            id: pointId,
            vector,
            payload: { ...finding, namespace },
          },
        ],
      });

      saved++;
      logger.debug(`finding_store: saved "${finding.title}" (${finding.severity})`);
    } catch (err) {
      logger.warn(`finding_store: failed to save "${finding.title}":`, err);
    }
  }

  // Update Redis cache with all open findings
  try {
    const allFindings = await getAllFindings(namespace);
    await updateRedisCache(allFindings);
  } catch {
    // Non-fatal
  }

  logger.info(`finding_store: saved ${saved}/${findings.length} findings (ns=${namespace})`);
  return saved;
}

/**
 * Retrieves all findings from Qdrant, with confidence decay applied.
 */
export async function getAllFindings(
  namespace: FindingNamespace = "production",
  now = Date.now(),
): Promise<AdversarialFinding[]> {
  try {
    await ensureFindingsCollection();

    const findings: AdversarialFinding[] = [];
    let offset: string | number | null = null;

    for (let page = 0; page < 50; page++) {
      const body: Record<string, unknown> = {
        limit: 100,
        with_payload: true,
        with_vector: false,
        filter: {
          must: [{ key: "namespace", match: { value: namespace } }],
        },
      };
      if (offset !== null) body.offset = offset;

      const res = await qdrant<{
        result: {
          points: Array<{ payload: AdversarialFinding & { namespace: string } }>;
          next_page_offset: string | number | null;
        };
      }>("POST", `/collections/${FINDINGS_COLLECTION}/points/scroll`, body);

      for (const pt of res.result.points) {
        const f = pt.payload;
        // Apply confidence decay
        f.confidence = decayedConfidence(
          f.confidence,
          f.category,
          f.timestamp,
          now,
        );
        findings.push(f);
      }

      if (!res.result.next_page_offset) break;
      offset = res.result.next_page_offset;
    }

    return findings;
  } catch (err) {
    logger.warn("finding_store: getAllFindings failed:", err);
    return [];
  }
}

/**
 * Searches findings semantically by query.
 */
export async function searchFindings(
  query: string,
  limit = 5,
  namespace: FindingNamespace = "production",
): Promise<AdversarialFinding[]> {
  try {
    const vector = await embedText(query);

    const result = await qdrant<{
      result: Array<{ payload: AdversarialFinding & { namespace: string }; score: number }>;
    }>("POST", `/collections/${FINDINGS_COLLECTION}/points/search`, {
      vector,
      limit,
      with_payload: true,
      score_threshold: 0.50,
      filter: {
        must: [{ key: "namespace", match: { value: namespace } }],
      },
    });

    return result.result.map((r) => r.payload);
  } catch (err) {
    logger.warn("finding_store: search failed:", err);
    return [];
  }
}

/**
 * Gets the latest findings from Redis cache (O(1) read).
 * Falls back to filesystem if Redis unavailable.
 */
export async function getLatestFindings(): Promise<AdversarialFinding[]> {
  // Try Redis
  const client = await getRedisClient();
  if (client) {
    try {
      const json = await client.get(REDIS_FINDINGS_LATEST);
      await client.disconnect().catch(() => {});
      if (json) return JSON.parse(json) as AdversarialFinding[];
    } catch {
      await client.disconnect().catch(() => {});
    }
  }

  // Filesystem fallback
  try {
    const fallbackPath = path.join(
      process.cwd(),
      ".brain",
      "findings",
      "latest.json",
    );
    if (fs.existsSync(fallbackPath)) {
      return JSON.parse(fs.readFileSync(fallbackPath, "utf-8")) as AdversarialFinding[];
    }
  } catch {
    // Non-fatal
  }

  return [];
}

/**
 * Gets finding stats from Redis cache.
 */
export async function getFindingStats(): Promise<FindingStoreStats | null> {
  const client = await getRedisClient();
  if (!client) return null;

  try {
    const json = await client.get(REDIS_FINDINGS_STATS);
    await client.disconnect().catch(() => {});
    if (json) return JSON.parse(json) as FindingStoreStats;
  } catch {
    await client.disconnect().catch(() => {});
  }

  return null;
}

/**
 * Marks a finding as fixed (by commit SHA).
 */
export async function markFindingFixed(
  findingId: string,
  commitSha: string,
  resolvedBy: "human" | "auto" = "auto",
): Promise<void> {
  try {
    // Search by finding ID in payload
    const res = await qdrant<{
      result: { points: Array<{ id: string; payload: AdversarialFinding }> };
    }>("POST", `/collections/${FINDINGS_COLLECTION}/points/scroll`, {
      limit: 1,
      with_payload: true,
      filter: { must: [{ key: "id", match: { value: findingId } }] },
    });

    if (res.result.points.length === 0) return;

    const point = res.result.points[0];
    const updated = {
      ...point.payload,
      status: "fixed" as const,
      fixedInCommit: commitSha,
      resolvedBy,
    };

    await qdrant("PUT", `/collections/${FINDINGS_COLLECTION}/points`, {
      points: [{ id: point.id, vector: new Array(VECTOR_SIZE).fill(0), payload: updated }],
    });

    logger.info(`finding_store: marked "${updated.title}" as fixed (commit=${commitSha.slice(0, 8)})`);
  } catch (err) {
    logger.warn(`finding_store: markFindingFixed failed for ${findingId}:`, err);
  }
}

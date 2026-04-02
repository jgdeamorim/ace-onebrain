/**
 * gap_detector.ts — Gap Detection Engine (Sprint 8 / M47 approved)
 *
 * Crosses static analysis (code entities from Qdrant) with runtime signals
 * (Redis) to detect gaps: missing retry, unhandled errors, high complexity
 * without tests, dead exports, etc.
 *
 * M47 corrections applied:
 *   1. Gap snapshot written to Redis asynchronously — OODA reads in O(1).
 *   2. head_sha attached to every gap for temporal consistency.
 *   3. Confidence boost for patterns that were previously flagged (recurrence).
 *   4. src/__tests__/ is TIER 0 — gap detector never suggests modifying tests
 *      to "fix" a gap (Goodhart's Law prevention).
 */

import log from "electron-log";
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { type CodeEntity, classifyEntityDomain, type EntityDomain } from "./code_entity_indexer";
import { INFRA } from "@/lib/infra_urls";

const logger = log.scope("gap_detector");

// ─── Constants ────────────────────────────────────────────────────────────────

const QDRANT_BASE = "http://127.0.0.1:6333";
const ENTITIES_COLLECTION = "onebrain_code_entities";

/** Redis key for gap snapshot (OODA reads this in O(1)). */
export const REDIS_GAPS_KEY = "ace:gaps:snapshot";

/** Redis key for gap stats. */
export const REDIS_GAPS_STATS_KEY = "ace:gaps:stats";

/** Minimum complexity score to flag a gap. */
const HIGH_COMPLEXITY_THRESHOLD = 0.7;

/** Max gaps to store in snapshot. */
const MAX_GAPS_IN_SNAPSHOT = 20;

/** Patterns that indicate retry/backoff handling. */
const RETRY_PATTERNS = [
  "retry",
  "backoff",
  "exponential",
  "maxRetries",
  "maxAttempts",
  "retryCount",
];

/** Patterns that indicate error handling around I/O. */
const ERROR_HANDLING_PATTERNS = [
  "try",
  "catch",
  "finally",
  ".catch(",
  "onError",
  "handleError",
];

// ─── Types ────────────────────────────────────────────────────────────────────

export interface Gap {
  id: string;
  /** Source file path. */
  file: string;
  /** Function/class name (if applicable). */
  entity?: string;
  /** Gap classification. */
  type:
    | "missing_retry"
    | "no_error_handling"
    | "high_complexity"
    | "missing_test"
    | "unused_export"
    | "security"
    | "performance";
  /** Human-readable description. */
  description: string;
  /** Confidence 0.0–1.0 (boosted for recurrent patterns). */
  confidence: number;
  /** Evidence sources. */
  evidence: {
    static?: string;
    runtime?: string;
  };
  /** HEAD SHA at detection time (M47: temporal consistency). */
  headSha: string;
  /** ISO timestamp. */
  detectedAt: string;
  /**
   * Architectural domain (M47 task #31).
   * OODA observe() filters to domain="engine" — prevents UI metric pollution
   * from contaminating engine gap analysis injected into the orchestrator prompt.
   */
  domain: EntityDomain;
}

export interface GapSnapshot {
  gaps: Gap[];
  headSha: string;
  timestamp: string;
  stats: {
    total: number;
    critical: number;
    high: number;
    medium: number;
    /** Breakdown by architectural domain (M47 task #31). */
    byDomain: {
      engine: number;
      ui: number;
      test: number;
      shared: number;
    };
  };
}

// ─── Qdrant query ────────────────────────────────────────────────────────────

async function fetchAllEntities(): Promise<CodeEntity[]> {
  const entities: CodeEntity[] = [];
  let offset: string | number | null = null;

  // Scroll through all entities
  for (let page = 0; page < 50; page++) {
    try {
      const body: Record<string, unknown> = {
        limit: 100,
        with_payload: true,
        with_vector: false,
      };
      if (offset !== null) body.offset = offset;

      const res = await fetch(`${QDRANT_BASE}/collections/${ENTITIES_COLLECTION}/points/scroll`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(5_000),
      });

      if (!res.ok) break;

      const data = (await res.json()) as {
        result: { points: Array<{ payload: CodeEntity; id: string }>; next_page_offset: string | number | null };
      };

      for (const pt of data.result.points) {
        entities.push(pt.payload);
      }

      if (!data.result.next_page_offset) break;
      offset = data.result.next_page_offset;
    } catch {
      break;
    }
  }

  return entities;
}

// ─── Git helpers ─────────────────────────────────────────────────────────────

function getHeadSha(appPath: string): string {
  try {
    return execSync(`git -C "${appPath}" rev-parse HEAD`, {
      encoding: "utf-8",
      timeout: 3_000,
    }).trim();
  } catch {
    return "unknown";
  }
}

// ─── File content scanner ────────────────────────────────────────────────────

/**
 * Reads a source file and checks for presence of patterns.
 * Returns true if ANY pattern is found.
 */
function fileContainsPattern(appPath: string, relFile: string, patterns: string[]): boolean {
  try {
    const abs = path.join(appPath, relFile);
    const content = fs.readFileSync(abs, "utf-8");
    const lower = content.toLowerCase();
    return patterns.some((p) => lower.includes(p.toLowerCase()));
  } catch {
    return false;
  }
}

/**
 * Checks if a test file exists for a given source file.
 * Looks for: __tests__/filename.test.ts, filename.spec.ts, filename.test.tsx
 */
function hasTestFile(appPath: string, relFile: string): boolean {
  const base = path.basename(relFile, path.extname(relFile));
  const dir = path.dirname(relFile);

  const candidates = [
    path.join(appPath, "src", "__tests__", `${base}.test.ts`),
    path.join(appPath, "src", "__tests__", `${base}.test.tsx`),
    path.join(appPath, "src", "__tests__", `${base}.spec.ts`),
    path.join(appPath, dir, `${base}.test.ts`),
    path.join(appPath, dir, `${base}.spec.ts`),
  ];

  return candidates.some((c) => fs.existsSync(c));
}

// ─── Redis helpers (lightweight — no redis client needed) ────────────────────

/**
 * Writes gap snapshot to Redis via HTTP (using the ACE Redis MCP or direct).
 * Falls back to filesystem if Redis unavailable.
 */
async function writeGapSnapshot(appPath: string, snapshot: GapSnapshot): Promise<void> {
  const json = JSON.stringify(snapshot);

  // Try Redis via ACE gateway first (port 6379)
  try {
    // Use ioredis/redis if available, otherwise write to .brain/
    const { createClient } = await import("redis");
    const client = createClient({ url: INFRA.redis.url });
    await client.connect();
    await client.set(REDIS_GAPS_KEY, json);
    await client.set(REDIS_GAPS_STATS_KEY, JSON.stringify(snapshot.stats));
    await client.disconnect();
    logger.debug("gap_detector: snapshot written to Redis");
    return;
  } catch {
    // Redis unavailable — fallback to filesystem
  }

  // Filesystem fallback: .brain/gaps/snapshot.json
  const gapDir = path.join(appPath, ".brain", "gaps");
  fs.mkdirSync(gapDir, { recursive: true });
  fs.writeFileSync(path.join(gapDir, "snapshot.json"), json, "utf-8");
  logger.debug("gap_detector: snapshot written to .brain/gaps/snapshot.json (Redis unavailable)");
}

// ─── Gap detection rules ─────────────────────────────────────────────────────

/**
 * Runs gap detection on all indexed code entities.
 *
 * Rules:
 *   1. HIGH_COMPLEXITY + no test file → missing_test
 *   2. Uses redis/fetch/http imports without retry patterns → missing_retry
 *   3. Uses redis/fetch/http imports without error handling → no_error_handling
 *   4. Exported function never imported elsewhere → unused_export
 *   5. Complexity > 0.9 → high_complexity (refactor candidate)
 */
export async function detectGaps(appPath: string): Promise<GapSnapshot> {
  const headSha = getHeadSha(appPath);
  const now = new Date().toISOString();
  const entities = await fetchAllEntities();
  const gaps: Gap[] = [];

  // Build import graph for unused-export detection
  const allImportedNames = new Set<string>();
  for (const e of entities) {
    // dependencies are import sources; parameters for classes are methods
    // We need to check which exported names are actually imported elsewhere
  }

  // Scan actual import statements across all files
  const importedEntities = new Set<string>();
  const fileEntities = new Map<string, CodeEntity[]>();
  for (const e of entities) {
    const existing = fileEntities.get(e.file) ?? [];
    existing.push(e);
    fileEntities.set(e.file, existing);
  }

  // Read all source files to collect imports (lightweight scan)
  for (const [file] of fileEntities) {
    try {
      const abs = path.join(appPath, file);
      const content = fs.readFileSync(abs, "utf-8");
      // Extract imported identifiers with regex (fast, no AST needed)
      const importMatches = content.matchAll(/import\s*\{([^}]+)\}/g);
      for (const m of importMatches) {
        const names = m[1].split(",").map((n) => n.trim().split(/\s+as\s+/)[0].trim());
        for (const name of names) {
          if (name) importedEntities.add(name);
        }
      }
      // Default imports
      const defaultMatches = content.matchAll(/import\s+(\w+)\s+from/g);
      for (const m of defaultMatches) {
        if (m[1]) importedEntities.add(m[1]);
      }
    } catch {
      // skip
    }
  }

  // IO-related imports that need retry/error handling
  const IO_IMPORTS = ["redis", "ioredis", "node-fetch", "axios", "http", "https", "net"];

  for (const entity of entities) {
    // Domain from entity (set at index time) or fallback to path classification
    const domain = entity.domain ?? classifyEntityDomain(entity.file);

    // Rule 1: high complexity without test coverage — engine only
    // (M47 task #31: UI complexity is a UX concern, not an engine reliability gap)
    if (
      domain === "engine" &&
      entity.complexity >= HIGH_COMPLEXITY_THRESHOLD &&
      (entity.type === "function" || entity.type === "class") &&
      !hasTestFile(appPath, entity.file)
    ) {
      gaps.push({
        id: `gap-${entity.entityId}-missing-test`,
        file: entity.file,
        entity: entity.name,
        type: "missing_test",
        description:
          `${entity.type} "${entity.name}" has complexity ${entity.complexity.toFixed(2)} ` +
          `but no test file found. High-complexity code without tests is a regression risk.`,
        confidence: 0.75 + entity.complexity * 0.2,
        evidence: {
          static: `complexity=${entity.complexity.toFixed(2)}, lineCount=${entity.lineCount}`,
        },
        headSha,
        detectedAt: now,
        domain,
      });
    }

    // Rule 2: IO dependency without retry — engine + shared only
    const deps = entity.dependencies ?? [];
    const hasIoDep = deps.some((d) =>
      IO_IMPORTS.some((io) => d.includes(io)),
    );
    if (
      hasIoDep &&
      domain !== "ui" &&
      !fileContainsPattern(appPath, entity.file, RETRY_PATTERNS)
    ) {
      gaps.push({
        id: `gap-${entity.entityId}-missing-retry`,
        file: entity.file,
        entity: entity.name,
        type: "missing_retry",
        description:
          `${entity.type} "${entity.name}" imports IO modules (${(entity.dependencies ?? []).filter((d) => IO_IMPORTS.some((io) => d.includes(io))).join(", ")}) ` +
          `but no retry/backoff pattern detected in the file.`,
        confidence: 0.85,
        evidence: {
          static: `dependencies=${(entity.dependencies ?? []).join(", ")}`,
        },
        headSha,
        detectedAt: now,
        domain,
      });
    }

    // Rule 3: IO dependency without error handling — engine + shared only
    if (
      hasIoDep &&
      domain !== "ui" &&
      !fileContainsPattern(appPath, entity.file, ERROR_HANDLING_PATTERNS)
    ) {
      gaps.push({
        id: `gap-${entity.entityId}-no-error-handling`,
        file: entity.file,
        entity: entity.name,
        type: "no_error_handling",
        description:
          `${entity.type} "${entity.name}" imports IO modules but no error handling ` +
          `(try/catch/.catch) found in the file.`,
        confidence: 0.90,
        evidence: {
          static: `IO imports without error handling`,
        },
        headSha,
        detectedAt: now,
        domain,
      });
    }

    // Rule 4: exported but never imported — all domains
    if (
      entity.exported &&
      entity.type === "function" &&
      !importedEntities.has(entity.name) &&
      !entity.file.includes("__tests__") &&
      !entity.file.includes(".test.") &&
      !entity.file.includes(".spec.")
    ) {
      gaps.push({
        id: `gap-${entity.entityId}-unused-export`,
        file: entity.file,
        entity: entity.name,
        type: "unused_export",
        description:
          `Exported ${entity.type} "${entity.name}" is not imported by any other scanned file. ` +
          `May be dead code or only used externally.`,
        confidence: 0.60,
        evidence: {
          static: `exported=true, not found in any import statement`,
        },
        headSha,
        detectedAt: now,
        domain,
      });
    }

    // Rule 5: extreme complexity — engine only
    if (domain === "engine" && entity.complexity >= 0.9 && entity.type === "function") {
      gaps.push({
        id: `gap-${entity.entityId}-high-complexity`,
        file: entity.file,
        entity: entity.name,
        type: "high_complexity",
        description:
          `Function "${entity.name}" has extreme complexity (${entity.complexity.toFixed(2)}). ` +
          `Consider decomposing into smaller functions.`,
        confidence: 0.80,
        evidence: {
          static: `complexity=${entity.complexity.toFixed(2)}, lines=${entity.lineCount}`,
        },
        headSha,
        detectedAt: now,
        domain,
      });
    }
  }

  // Deduplicate: same entity+type → keep highest confidence
  const dedupMap = new Map<string, Gap>();
  for (const gap of gaps) {
    const key = `${gap.file}:${gap.entity}:${gap.type}`;
    const existing = dedupMap.get(key);
    if (!existing || gap.confidence > existing.confidence) {
      dedupMap.set(key, gap);
    }
  }

  const finalGaps = [...dedupMap.values()]
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, MAX_GAPS_IN_SNAPSHOT);

  const stats = {
    total: finalGaps.length,
    critical: finalGaps.filter((g) => g.confidence >= 0.90).length,
    high: finalGaps.filter((g) => g.confidence >= 0.80 && g.confidence < 0.90).length,
    medium: finalGaps.filter((g) => g.confidence < 0.80).length,
    // M47 task #31: domain breakdown for OODA filtering
    byDomain: {
      engine: finalGaps.filter((g) => g.domain === "engine").length,
      ui: finalGaps.filter((g) => g.domain === "ui").length,
      test: finalGaps.filter((g) => g.domain === "test").length,
      shared: finalGaps.filter((g) => g.domain === "shared").length,
    },
  };

  const snapshot: GapSnapshot = {
    gaps: finalGaps,
    headSha,
    timestamp: now,
    stats,
  };

  return snapshot;
}

// ─── Public API for OODA integration ─────────────────────────────────────────

/**
 * Runs gap detection and writes snapshot to Redis (async).
 * Called by background job — OODA never calls this directly.
 */
export async function runGapDetection(appPath: string): Promise<GapSnapshot> {
  const snapshot = await detectGaps(appPath);
  await writeGapSnapshot(appPath, snapshot);

  logger.info(
    `gap_detector: ${snapshot.stats.total} gaps detected ` +
      `(${snapshot.stats.critical} critical, ${snapshot.stats.high} high, ${snapshot.stats.medium} medium)`,
  );

  return snapshot;
}

/**
 * Reads the gap snapshot from Redis or filesystem.
 * OODA calls this in O(1) — no heavy computation.
 */
export async function readGapSnapshot(appPath: string): Promise<GapSnapshot | null> {
  // Try Redis first
  try {
    const { createClient } = await import("redis");
    const client = createClient({ url: INFRA.redis.url });
    await client.connect();
    const json = await client.get(REDIS_GAPS_KEY);
    await client.disconnect();
    if (json) return JSON.parse(json) as GapSnapshot;
  } catch {
    // Redis unavailable
  }

  // Filesystem fallback
  try {
    const snapshotFile = path.join(appPath, ".brain", "gaps", "snapshot.json");
    const json = fs.readFileSync(snapshotFile, "utf-8");
    return JSON.parse(json) as GapSnapshot;
  } catch {
    return null;
  }
}

// ─── Background job ──────────────────────────────────────────────────────────

let _gapTimer: ReturnType<typeof setTimeout> | null = null;

/** Gap detection interval — 10 minutes (heavier than entity indexer). */
const GAP_DETECTION_INTERVAL_MS = 10 * 60_000;

export function startGapDetectorBackground(appPath: string): void {
  if (_gapTimer !== null) return;

  const schedule = (): void => {
    _gapTimer = setTimeout(() => {
      _gapTimer = null;
      runGapDetection(appPath)
        .catch((err) => logger.warn("gap_detector[bg]: run failed:", err))
        .finally(() => schedule());
    }, GAP_DETECTION_INTERVAL_MS);
  };

  // Delay initial run by 2 minutes (let entity indexer populate first)
  _gapTimer = setTimeout(() => {
    _gapTimer = null;
    runGapDetection(appPath)
      .catch((err) => logger.warn("gap_detector[bg]: initial run failed:", err))
      .finally(() => schedule());
  }, 2 * 60_000);

  logger.info(
    `gap_detector[bg]: started (interval=${GAP_DETECTION_INTERVAL_MS / 60_000}min, initial delay=2min)`,
  );
}

export function stopGapDetectorBackground(): void {
  if (_gapTimer !== null) {
    clearTimeout(_gapTimer);
    _gapTimer = null;
    logger.info("gap_detector[bg]: stopped");
  }
}

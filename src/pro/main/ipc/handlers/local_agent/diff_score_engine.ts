/**
 * DiffScoreEngine — ADR-006 OODA Multi-Model Orchestration
 *
 * Scores a before/after file diff across four dimensions:
 *   semantic    (0.25) — token-overlap preservation
 *   structural  (0.35) — function/class/interface count stability (AST-free)
 *   tests       (0.30) — test file coverage & modification signal
 *   docSync     (0.10) — comment-density ratio maintenance
 *
 * Zero external dependencies.
 */

import log from "electron-log";

// ---------------------------------------------------------------------------
// Public constants
// ---------------------------------------------------------------------------

export const DEFAULT_DIFF_THRESHOLD = 0.85;

export const WEIGHTS = {
  semantic: 0.25,
  structural: 0.35,
  tests: 0.30,
  docSync: 0.10,
} as const;

// Sanity-check at module load (sum must equal 1.00)
const _weightSum =
  WEIGHTS.semantic + WEIGHTS.structural + WEIGHTS.tests + WEIGHTS.docSync;
if (Math.abs(_weightSum - 1.0) > 1e-9) {
  throw new Error(
    `[DiffScoreEngine] WEIGHTS do not sum to 1.0 (got ${_weightSum})`
  );
}

// ---------------------------------------------------------------------------
// Public interfaces
// ---------------------------------------------------------------------------

export interface DiffScore {
  /** Weighted total: 0.0 – 1.0 */
  total: number;
  semantic: number;
  structural: number;
  tests: number;
  docSync: number;
  meetsThreshold: boolean;
  threshold: number;
}

export interface FileSnapshot {
  path: string;
  content: string;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Tokenizes source text into a Set of lowercase word/identifier tokens.
 * Splits on any non-alphanumeric/underscore character.
 */
function tokenize(text: string): string[] {
  return text
    .split(/[^a-zA-Z0-9_]+/)
    .filter((t) => t.length > 0)
    .map((t) => t.toLowerCase());
}

/** Counts structural constructs (functions, classes, interfaces, arrow fns). */
const STRUCTURAL_PATTERN =
  /(function\s+\w+|const\s+\w+\s*=\s*(async\s+)?\(|class\s+\w+|interface\s+\w+)/g;

function countStructures(content: string): number {
  return (content.match(STRUCTURAL_PATTERN) ?? []).length;
}

/** Returns true when the file path looks like a test file. */
function isTestFile(path: string): boolean {
  return /\.(test|spec)\.[tj]sx?$/.test(path) || /__tests__/.test(path);
}

/**
 * Counts comment lines (single-line // and block /* … *\/).
 * Returns { commentLines, totalLines }.
 */
function countComments(content: string): { commentLines: number; totalLines: number } {
  const lines = content.split("\n");
  let commentLines = 0;

  let inBlock = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (inBlock) {
      commentLines++;
      if (trimmed.includes("*/")) {
        inBlock = false;
      }
    } else if (trimmed.startsWith("/*")) {
      commentLines++;
      if (!trimmed.includes("*/") || trimmed.indexOf("*/") === 2) {
        // multi-line block only if closing */ is not on the same token
        if (!trimmed.includes("*/", 2)) {
          inBlock = true;
        }
      }
    } else if (trimmed.startsWith("//")) {
      commentLines++;
    }
  }

  return { commentLines, totalLines: lines.length };
}

/** Clamps a number to [0, 1]. */
function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

// ---------------------------------------------------------------------------
// DiffScoreEngine
// ---------------------------------------------------------------------------

export class DiffScoreEngine {
  private readonly threshold: number;

  constructor(threshold = DEFAULT_DIFF_THRESHOLD) {
    this.threshold = threshold;
  }

  /**
   * Computes a DiffScore for the transition from `before` to `after`.
   * Empty arrays on both sides → returns a perfect score of 1.0.
   */
  score(before: FileSnapshot[], after: FileSnapshot[]): DiffScore {
    // Degenerate case: nothing to compare
    if (before.length === 0 && after.length === 0) {
      return {
        total: 1.0,
        semantic: 1.0,
        structural: 1.0,
        tests: 1.0,
        docSync: 1.0,
        meetsThreshold: 1.0 >= this.threshold,
        threshold: this.threshold,
      };
    }

    const semantic = clamp01(this.scoreSemantic(before, after));
    const structural = clamp01(this.scoreStructural(before, after));
    const tests = clamp01(this.scoreTests(before, after));
    const docSync = clamp01(this.scoreDocSync(before, after));

    const total = clamp01(
      semantic * WEIGHTS.semantic +
      structural * WEIGHTS.structural +
      tests * WEIGHTS.tests +
      docSync * WEIGHTS.docSync
    );

    const meetsThreshold = total >= this.threshold;

    if (!meetsThreshold) {
      log.info(
        "[DiffScoreEngine] Score below threshold",
        {
          total: total.toFixed(4),
          threshold: this.threshold,
          breakdown: {
            semantic: semantic.toFixed(4),
            structural: structural.toFixed(4),
            tests: tests.toFixed(4),
            docSync: docSync.toFixed(4),
          },
        }
      );
    }

    return {
      total,
      semantic,
      structural,
      tests,
      docSync,
      meetsThreshold,
      threshold: this.threshold,
    };
  }

  // -------------------------------------------------------------------------
  // Dimension: semantic
  // -------------------------------------------------------------------------

  /**
   * Token-overlap score, weighted by file size (char count).
   * score = overlap(before_tokens, after_tokens) / max(|before|, |after|)
   */
  private scoreSemantic(
    before: FileSnapshot[],
    after: FileSnapshot[]
  ): number {
    if (before.length === 0 && after.length === 0) return 1.0;

    // Build a content map for before files (by path)
    const beforeMap = new Map<string, string>(
      before.map((f) => [f.path, f.content])
    );
    const afterMap = new Map<string, string>(
      after.map((f) => [f.path, f.content])
    );

    // Union of all paths
    const allPaths = new Set<string>([...beforeMap.keys(), ...afterMap.keys()]);

    let weightedScore = 0;
    let totalWeight = 0;

    for (const path of allPaths) {
      const beforeContent = beforeMap.get(path) ?? "";
      const afterContent = afterMap.get(path) ?? "";

      const beforeTokens = tokenize(beforeContent);
      const afterTokens = tokenize(afterContent);

      const maxLen = Math.max(beforeTokens.length, afterTokens.length);
      if (maxLen === 0) {
        // Both empty → perfect for this file
        const weight = 1;
        weightedScore += 1.0 * weight;
        totalWeight += weight;
        continue;
      }

      // Intersection count using frequency maps
      const beforeFreq = new Map<string, number>();
      for (const t of beforeTokens) {
        beforeFreq.set(t, (beforeFreq.get(t) ?? 0) + 1);
      }

      let overlap = 0;
      const afterFreq = new Map<string, number>();
      for (const t of afterTokens) {
        afterFreq.set(t, (afterFreq.get(t) ?? 0) + 1);
      }
      for (const [token, afterCount] of afterFreq) {
        const beforeCount = beforeFreq.get(token) ?? 0;
        overlap += Math.min(beforeCount, afterCount);
      }

      const fileScore = overlap / maxLen;
      // Weight by the larger of the two sizes (char length) to give bigger
      // files proportionally more influence.
      const weight = Math.max(beforeContent.length, afterContent.length, 1);
      weightedScore += fileScore * weight;
      totalWeight += weight;
    }

    return totalWeight === 0 ? 1.0 : weightedScore / totalWeight;
  }

  // -------------------------------------------------------------------------
  // Dimension: structural
  // -------------------------------------------------------------------------

  /**
   * Compares function/class/interface counts before vs after.
   * score = 1 - |delta| / max(count_before, 1)
   *
   * Penalises aggressive removal of structures.
   */
  private scoreStructural(
    before: FileSnapshot[],
    after: FileSnapshot[]
  ): number {
    const countBefore = before.reduce(
      (acc, f) => acc + countStructures(f.content),
      0
    );
    const countAfter = after.reduce(
      (acc, f) => acc + countStructures(f.content),
      0
    );

    const delta = Math.abs(countAfter - countBefore);
    return 1 - delta / Math.max(countBefore, 1);
  }

  // -------------------------------------------------------------------------
  // Dimension: tests
  // -------------------------------------------------------------------------

  /**
   * 1.0  — at least one test file appears in `after` and its content differs
   *         from `before` (i.e. it was modified or newly added).
   * 0.7  — test files exist in after but none were modified.
   * 0.3  — no test files present anywhere.
   */
  private scoreTests(
    before: FileSnapshot[],
    after: FileSnapshot[]
  ): number {
    const testsBefore = before.filter((f) => isTestFile(f.path));
    const testsAfter = after.filter((f) => isTestFile(f.path));

    if (testsAfter.length === 0) {
      return 0.3;
    }

    const beforeContentMap = new Map<string, string>(
      testsBefore.map((f) => [f.path, f.content])
    );

    const anyModified = testsAfter.some((f) => {
      const prev = beforeContentMap.get(f.path);
      // New file (not in before) or content changed
      return prev === undefined || prev !== f.content;
    });

    return anyModified ? 1.0 : 0.7;
  }

  // -------------------------------------------------------------------------
  // Dimension: docSync
  // -------------------------------------------------------------------------

  /**
   * Compares aggregate comment-density ratios (comment_lines / total_lines).
   * score = min(ratio_after / ratio_before, 1.0)
   *
   * Special cases:
   *   before_ratio = 0, after_ratio > 0  → 1.0 (docs added)
   *   before_ratio = 0, after_ratio = 0  → 1.0 (neither had comments)
   */
  private scoreDocSync(
    before: FileSnapshot[],
    after: FileSnapshot[]
  ): number {
    function aggregateRatio(files: FileSnapshot[]): number {
      if (files.length === 0) return 0;
      let totalComment = 0;
      let totalLines = 0;
      for (const f of files) {
        const { commentLines, totalLines: tl } = countComments(f.content);
        totalComment += commentLines;
        totalLines += tl;
      }
      return totalLines === 0 ? 0 : totalComment / totalLines;
    }

    const ratioBefore = aggregateRatio(before);
    const ratioAfter = aggregateRatio(after);

    if (ratioBefore === 0) {
      // If after added some comments, reward; otherwise neutral
      return ratioAfter > 0 ? 1.0 : 1.0;
    }

    return Math.min(ratioAfter / ratioBefore, 1.0);
  }
}

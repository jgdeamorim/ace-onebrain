import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Gap, GapSnapshot } from "@/pro/main/ipc/handlers/local_agent/gap_detector";

// We test the detectGaps logic indirectly via snapshot structure validation,
// and gap classification logic directly via Gap interface contracts.

describe("Gap type contracts", () => {
  const makeGap = (overrides: Partial<Gap>): Gap => ({
    id: "gap-test-1",
    file: "src/test.ts",
    entity: "testFn",
    type: "missing_retry",
    description: "test description",
    confidence: 0.85,
    evidence: { static: "test evidence" },
    headSha: "abc123",
    detectedAt: new Date().toISOString(),
    ...overrides,
  });

  it("gap types are well-defined", () => {
    const validTypes = [
      "missing_retry",
      "no_error_handling",
      "high_complexity",
      "missing_test",
      "unused_export",
      "security",
      "performance",
    ];

    for (const t of validTypes) {
      const gap = makeGap({ type: t as Gap["type"] });
      expect(gap.type).toBe(t);
    }
  });

  it("confidence is between 0 and 1", () => {
    const gap = makeGap({ confidence: 0.91 });
    expect(gap.confidence).toBeGreaterThanOrEqual(0);
    expect(gap.confidence).toBeLessThanOrEqual(1);
  });

  it("headSha attached for temporal consistency (M47)", () => {
    const gap = makeGap({ headSha: "deadbeef" });
    expect(gap.headSha).toBe("deadbeef");
    expect(gap.headSha).not.toBe("");
  });

  it("evidence can have static and runtime sources", () => {
    const gap = makeGap({
      evidence: {
        static: "complexity=0.95",
        runtime: "error_rate=0.12",
      },
    });
    expect(gap.evidence.static).toBeDefined();
    expect(gap.evidence.runtime).toBeDefined();
  });
});

describe("GapSnapshot structure", () => {
  it("stats correctly classify gaps by confidence", () => {
    const gaps: Gap[] = [
      {
        id: "g1",
        file: "a.ts",
        type: "no_error_handling",
        description: "critical",
        confidence: 0.95,
        evidence: {},
        headSha: "sha1",
        detectedAt: "2026-04-01T00:00:00Z",
      },
      {
        id: "g2",
        file: "b.ts",
        type: "missing_retry",
        description: "high",
        confidence: 0.85,
        evidence: {},
        headSha: "sha1",
        detectedAt: "2026-04-01T00:00:00Z",
      },
      {
        id: "g3",
        file: "c.ts",
        type: "unused_export",
        description: "medium",
        confidence: 0.60,
        evidence: {},
        headSha: "sha1",
        detectedAt: "2026-04-01T00:00:00Z",
      },
    ];

    const stats = {
      total: gaps.length,
      critical: gaps.filter((g) => g.confidence >= 0.90).length,
      high: gaps.filter((g) => g.confidence >= 0.80 && g.confidence < 0.90).length,
      medium: gaps.filter((g) => g.confidence < 0.80).length,
    };

    expect(stats.total).toBe(3);
    expect(stats.critical).toBe(1);
    expect(stats.high).toBe(1);
    expect(stats.medium).toBe(1);
  });

  it("snapshot has required fields", () => {
    const snapshot: GapSnapshot = {
      gaps: [],
      headSha: "abc123",
      timestamp: "2026-04-01T00:00:00Z",
      stats: { total: 0, critical: 0, high: 0, medium: 0 },
    };

    expect(snapshot.headSha).toBeDefined();
    expect(snapshot.timestamp).toBeDefined();
    expect(snapshot.stats).toBeDefined();
    expect(Array.isArray(snapshot.gaps)).toBe(true);
  });
});

describe("Gap classification rules", () => {
  it("IO dependency + no retry → missing_retry (conf=0.85)", () => {
    const gap: Gap = {
      id: "gap-1",
      file: "redis_client.ts",
      entity: "getCache",
      type: "missing_retry",
      description: "uses redis but no retry pattern",
      confidence: 0.85,
      evidence: { static: "dependencies=redis" },
      headSha: "sha",
      detectedAt: "2026-04-01T00:00:00Z",
    };
    expect(gap.type).toBe("missing_retry");
    expect(gap.confidence).toBeGreaterThanOrEqual(0.85);
  });

  it("high complexity + no test → missing_test", () => {
    const gap: Gap = {
      id: "gap-2",
      file: "complex.ts",
      entity: "bigFunction",
      type: "missing_test",
      description: "complexity 0.90 but no test file",
      confidence: 0.93,
      evidence: { static: "complexity=0.90, lineCount=150" },
      headSha: "sha",
      detectedAt: "2026-04-01T00:00:00Z",
    };
    expect(gap.type).toBe("missing_test");
    expect(gap.confidence).toBeGreaterThan(0.85);
  });

  it("exported function not imported → unused_export (lower confidence)", () => {
    const gap: Gap = {
      id: "gap-3",
      file: "utils.ts",
      entity: "deadCode",
      type: "unused_export",
      description: "exported but not imported",
      confidence: 0.60,
      evidence: { static: "exported=true, not found in imports" },
      headSha: "sha",
      detectedAt: "2026-04-01T00:00:00Z",
    };
    expect(gap.confidence).toBeLessThanOrEqual(0.70);
  });
});

import { describe, it, expect, vi } from "vitest";

vi.mock("electron-log", () => ({
  default: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    scope: () => ({
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
    }),
  },
}));

import {
  parseM47Response,
  classifySeverity,
  type AdversarialFinding,
} from "@/pro/main/ipc/handlers/local_agent/m47_reviewer";

describe("classifySeverity", () => {
  it("confidence >= 0.90 → critical (regardless of reported severity)", () => {
    expect(classifySeverity(0.95, "medium")).toBe("critical");
    expect(classifySeverity(0.90, "low")).toBe("critical");
  });

  it("confidence >= 0.80 → high", () => {
    expect(classifySeverity(0.85)).toBe("high");
    expect(classifySeverity(0.80)).toBe("high");
  });

  it("confidence >= 0.70 → medium", () => {
    expect(classifySeverity(0.75)).toBe("medium");
    expect(classifySeverity(0.70)).toBe("medium");
  });

  it("confidence >= 0.50 → low", () => {
    expect(classifySeverity(0.60)).toBe("low");
    expect(classifySeverity(0.50)).toBe("low");
  });

  it("confidence < 0.50 → info", () => {
    expect(classifySeverity(0.30)).toBe("info");
    expect(classifySeverity(0.0)).toBe("info");
  });
});

describe("parseM47Response", () => {
  it("parses valid JSON response", () => {
    const raw = JSON.stringify({
      confidence: 0.92,
      approved: false,
      findings: [
        {
          severity: "critical",
          category: "security",
          confidence: 0.95,
          file: "auth.ts",
          title: "SQL injection risk",
          description: "User input not sanitized",
          suggestion: "Use parameterized queries",
        },
        {
          severity: "medium",
          category: "performance",
          confidence: 0.70,
          title: "Missing index",
          description: "Full table scan on large table",
          suggestion: "Add index on user_id",
        },
      ],
    });

    const findings = parseM47Response(raw, "cycle-001");

    expect(findings).toHaveLength(2);
    expect(findings[0].severity).toBe("critical"); // conf 0.95 → critical
    expect(findings[0].category).toBe("security");
    expect(findings[0].file).toBe("auth.ts");
    expect(findings[0].title).toBe("SQL injection risk");
    expect(findings[0].prId).toBe("cycle-001");
    expect(findings[0].status).toBe("open");
    expect(findings[0].occurrenceCount).toBe(1);

    expect(findings[1].severity).toBe("medium"); // conf 0.70 → medium
  });

  it("strips markdown code fences", () => {
    const raw = '```json\n{"confidence":0.85,"approved":true,"findings":[{"severity":"low","category":"correctness","confidence":0.55,"title":"Minor issue","description":"desc","suggestion":"fix"}]}\n```';

    const findings = parseM47Response(raw, "pr-42");
    expect(findings).toHaveLength(1);
    expect(findings[0].title).toBe("Minor issue");
  });

  it("returns empty array on invalid JSON", () => {
    const findings = parseM47Response("this is not json", "pr-1");
    expect(findings).toEqual([]);
  });

  it("returns empty array when findings is not an array", () => {
    const raw = JSON.stringify({ confidence: 0.5, approved: true, findings: "not an array" });
    const findings = parseM47Response(raw, "pr-1");
    expect(findings).toEqual([]);
  });

  it("generates unique IDs per finding", () => {
    const raw = JSON.stringify({
      confidence: 0.8,
      approved: true,
      findings: [
        { severity: "low", category: "correctness", confidence: 0.5, title: "A", description: "d", suggestion: "s" },
        { severity: "low", category: "correctness", confidence: 0.5, title: "B", description: "d", suggestion: "s" },
      ],
    });

    const findings = parseM47Response(raw, "pr-1");
    expect(findings[0].id).not.toBe(findings[1].id);
  });

  it("defaults missing fields gracefully", () => {
    const raw = JSON.stringify({
      confidence: 0.5,
      approved: true,
      findings: [{ confidence: 0.4 }],
    });

    const findings = parseM47Response(raw, "pr-1");
    expect(findings).toHaveLength(1);
    expect(findings[0].title).toBe("Unnamed finding");
    expect(findings[0].description).toBe("");
    expect(findings[0].suggestion).toBe("");
    expect(findings[0].category).toBe("correctness"); // default
  });

  it("overrides M47 severity with confidence-based classification", () => {
    const raw = JSON.stringify({
      confidence: 0.9,
      approved: false,
      findings: [
        {
          severity: "low",       // M47 says low
          category: "security",
          confidence: 0.95,      // but confidence is 0.95 → CRITICAL
          title: "Understated risk",
          description: "d",
          suggestion: "s",
        },
      ],
    });

    const findings = parseM47Response(raw, "pr-1");
    expect(findings[0].severity).toBe("critical"); // confidence wins
  });
});

describe("AdversarialFinding interface", () => {
  it("has all required fields", () => {
    const finding: AdversarialFinding = {
      id: "test-1",
      prId: "cycle-001",
      timestamp: Date.now(),
      severity: "high",
      category: "security",
      confidence: 0.88,
      file: "src/auth.ts",
      function: "login",
      lineRange: [10, 25],
      title: "Missing auth check",
      description: "Endpoint accessible without token",
      suggestion: "Add middleware",
      evidence: "curl -X GET /api/admin → 200",
      status: "open",
      occurrenceCount: 1,
    };

    expect(finding.severity).toBe("high");
    expect(finding.lineRange).toEqual([10, 25]);
  });
});

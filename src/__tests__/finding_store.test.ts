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

vi.mock("@/main/settings", () => ({
  readSettings: vi.fn().mockResolvedValue({}),
}));

import { decayedConfidence } from "@/pro/main/ipc/handlers/local_agent/finding_store";

const MS_PER_DAY = 86_400_000;

describe("decayedConfidence — linear decay (non-security)", () => {
  it("no decay when age is 0", () => {
    const now = Date.now();
    expect(decayedConfidence(0.90, "performance", now, now)).toBe(0.90);
  });

  it("decays 0.01/day for non-security findings", () => {
    const now = Date.now();
    const tenDaysAgo = now - 10 * MS_PER_DAY;
    const result = decayedConfidence(0.90, "performance", tenDaysAgo, now);
    expect(result).toBeCloseTo(0.80, 2); // 0.90 - 10 × 0.01
  });

  it("clamps to 0 (never negative)", () => {
    const now = Date.now();
    const hundredDaysAgo = now - 200 * MS_PER_DAY;
    const result = decayedConfidence(0.50, "correctness", hundredDaysAgo, now);
    expect(result).toBe(0);
  });

  it("applies to all non-security categories", () => {
    const now = Date.now();
    const fiveDaysAgo = now - 5 * MS_PER_DAY;

    for (const cat of ["performance", "correctness", "architecture", "reliability", "cost"]) {
      const result = decayedConfidence(0.90, cat, fiveDaysAgo, now);
      expect(result).toBeCloseTo(0.85, 2);
    }
  });
});

describe("decayedConfidence — logarithmic decay (security)", () => {
  it("no decay when age is 0", () => {
    const now = Date.now();
    expect(decayedConfidence(0.95, "security", now, now)).toBe(0.95);
  });

  it("retains ~50% after 90 days (half-life)", () => {
    const now = Date.now();
    const ninetyDaysAgo = now - 90 * MS_PER_DAY;
    const result = decayedConfidence(1.0, "security", ninetyDaysAgo, now);
    // 2^(-90/90) = 0.5
    expect(result).toBeCloseTo(0.50, 2);
  });

  it("retains ~25% after 180 days", () => {
    const now = Date.now();
    const days180ago = now - 180 * MS_PER_DAY;
    const result = decayedConfidence(1.0, "security", days180ago, now);
    // 2^(-180/90) = 0.25
    expect(result).toBeCloseTo(0.25, 2);
  });

  it("decays much slower than linear", () => {
    const now = Date.now();
    const thirtyDaysAgo = now - 30 * MS_PER_DAY;

    const securityDecay = decayedConfidence(0.90, "security", thirtyDaysAgo, now);
    const linearDecay = decayedConfidence(0.90, "performance", thirtyDaysAgo, now);

    // Security at 30 days: 0.90 × 2^(-30/90) ≈ 0.90 × 0.794 ≈ 0.714
    // Linear at 30 days: 0.90 - 0.30 = 0.60
    expect(securityDecay).toBeGreaterThan(linearDecay);
  });

  it("never reaches exactly 0 (asymptotic)", () => {
    const now = Date.now();
    const yearAgo = now - 365 * MS_PER_DAY;
    const result = decayedConfidence(0.95, "security", yearAgo, now);
    // 2^(-365/90) ≈ 0.055 × 0.95 ≈ 0.053
    expect(result).toBeGreaterThan(0);
    expect(result).toBeLessThan(0.10);
  });
});

describe("decayedConfidence — edge cases", () => {
  it("handles future timestamp (no decay)", () => {
    const now = Date.now();
    const future = now + 1000;
    expect(decayedConfidence(0.90, "security", future, now)).toBe(0.90);
  });

  it("handles confidence 0", () => {
    const now = Date.now();
    expect(decayedConfidence(0, "performance", now - MS_PER_DAY, now)).toBe(0);
  });

  it("handles confidence 1.0", () => {
    const now = Date.now();
    const result = decayedConfidence(1.0, "performance", now - 1 * MS_PER_DAY, now);
    expect(result).toBeCloseTo(0.99, 2);
  });
});

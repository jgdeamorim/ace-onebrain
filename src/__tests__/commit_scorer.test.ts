import { describe, it, expect } from "vitest";
import {
  neutralBelief,
  posteriorMean,
  posteriorEffective,
  edgeWeight,
  passesGate,
  recordCited,
  rankCandidates,
  DECAY_RATE,
  COSINE_GATE_THRESHOLD,
  DIFF_SCORE_SUCCESS_THRESHOLD,
  EDGE_WEIGHT_W1,
  EDGE_WEIGHT_W2,
} from "@/pro/main/ipc/handlers/local_agent/commit_scorer";

describe("neutralBelief", () => {
  it("initialises with Jeffreys prior alpha=1, beta=1", () => {
    const b = neutralBelief("abc123");
    expect(b.alpha).toBe(1);
    expect(b.beta).toBe(1);
    expect(b.lastCitedAt).toBe(0);
    expect(b.commitId).toBe("abc123");
  });

  it("posterior_mean of neutral prior is 0.5", () => {
    expect(posteriorMean(neutralBelief("x"))).toBe(0.5);
  });
});

describe("posteriorMean", () => {
  it("increases with alpha", () => {
    const b = { commitId: "x", alpha: 5, beta: 1, lastCitedAt: 0 };
    expect(posteriorMean(b)).toBeCloseTo(5 / 6);
  });

  it("decreases with beta", () => {
    const b = { commitId: "x", alpha: 1, beta: 5, lastCitedAt: 0 };
    expect(posteriorMean(b)).toBeCloseTo(1 / 6);
  });
});

describe("posteriorEffective — temporal decay", () => {
  it("equals posteriorMean when lastCitedAt=0 (never cited)", () => {
    const b = { commitId: "x", alpha: 3, beta: 1, lastCitedAt: 0 };
    expect(posteriorEffective(b)).toBe(posteriorMean(b));
  });

  it("decays over time", () => {
    const now = Date.now();
    const tenDaysAgo = now - 10 * 86_400_000;
    const b = { commitId: "x", alpha: 4, beta: 1, lastCitedAt: tenDaysAgo };
    const mean = posteriorMean(b); // 4/5 = 0.8
    const effective = posteriorEffective(b, now);
    // expected: 0.8 × (1 - 0.02)^10 ≈ 0.8 × 0.8171 ≈ 0.6537
    expect(effective).toBeLessThan(mean);
    expect(effective).toBeCloseTo(mean * Math.pow(1 - DECAY_RATE, 10), 4);
  });

  it("decays to near 0 after 100 days of inactivity", () => {
    const now = Date.now();
    const b = { commitId: "x", alpha: 10, beta: 1, lastCitedAt: now - 100 * 86_400_000 };
    expect(posteriorEffective(b, now)).toBeLessThan(0.2);
  });
});

describe("recordCited — beta only increments when retrieved_and_cited", () => {
  it("increments alpha on success", () => {
    const b = neutralBelief("x");
    const updated = recordCited(b, 0.90);
    expect(updated.alpha).toBe(2);
    expect(updated.beta).toBe(1);
    expect(updated.lastCitedAt).toBeGreaterThan(0);
  });

  it("increments beta on failure", () => {
    const b = neutralBelief("x");
    const updated = recordCited(b, 0.50);
    expect(updated.alpha).toBe(1);
    expect(updated.beta).toBe(2);
    expect(updated.lastCitedAt).toBeGreaterThan(0);
  });

  it("boundary: diffScore exactly at threshold goes to alpha", () => {
    const b = neutralBelief("x");
    const updated = recordCited(b, DIFF_SCORE_SUCCESS_THRESHOLD);
    expect(updated.alpha).toBe(2);
    expect(updated.beta).toBe(1);
  });

  it("does NOT mutate original belief", () => {
    const b = neutralBelief("x");
    recordCited(b, 0.90);
    expect(b.alpha).toBe(1); // original unchanged
  });
});

describe("edgeWeight", () => {
  it("uses linear combination (not multiplication)", () => {
    // w1=0.6, w2=0.4
    const w = edgeWeight(0.8, 0.7);
    expect(w).toBeCloseTo(0.6 * 0.8 + 0.4 * 0.7, 5);
  });

  it("clamps negative cosine to 0 via max(0, cosine)", () => {
    const w = edgeWeight(0.8, -0.5);
    expect(w).toBeCloseTo(0.6 * 0.8 + 0.4 * 0, 5);
    expect(w).toBeGreaterThan(0); // never negative
  });

  it("max weight approaches w1+w2=1.0 for perfect scores", () => {
    const w = edgeWeight(1.0, 1.0);
    expect(w).toBeCloseTo(EDGE_WEIGHT_W1 + EDGE_WEIGHT_W2, 5);
  });

  it("weights sum to 1.0", () => {
    expect(EDGE_WEIGHT_W1 + EDGE_WEIGHT_W2).toBe(1.0);
  });
});

describe("passesGate", () => {
  it("passes when cosine >= threshold", () => {
    expect(passesGate(COSINE_GATE_THRESHOLD)).toBe(true);
    expect(passesGate(0.99)).toBe(true);
  });

  it("blocks when cosine < threshold", () => {
    expect(passesGate(COSINE_GATE_THRESHOLD - 0.01)).toBe(false);
    expect(passesGate(0.0)).toBe(false);
  });
});

describe("rankCandidates", () => {
  it("excludes candidates below cosine gate", () => {
    const candidates = [
      { belief: neutralBelief("a"), cosine: 0.90 },
      { belief: neutralBelief("b"), cosine: 0.30 }, // below gate
    ];
    const ranked = rankCandidates(candidates);
    expect(ranked).toHaveLength(1);
    expect(ranked[0].belief.commitId).toBe("a");
  });

  it("ranks by posteriorEffective descending", () => {
    const good = { commitId: "good", alpha: 8, beta: 1, lastCitedAt: Date.now() };
    const bad = { commitId: "bad", alpha: 1, beta: 8, lastCitedAt: Date.now() };
    const candidates = [
      { belief: bad, cosine: 0.80 },
      { belief: good, cosine: 0.75 },
    ];
    const ranked = rankCandidates(candidates);
    expect(ranked[0].belief.commitId).toBe("good");
    expect(ranked[1].belief.commitId).toBe("bad");
  });

  it("returns empty array when all fail gate", () => {
    const candidates = [{ belief: neutralBelief("x"), cosine: 0.10 }];
    expect(rankCandidates(candidates)).toHaveLength(0);
  });
});

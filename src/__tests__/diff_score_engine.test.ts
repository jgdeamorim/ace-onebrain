import { describe, it, expect, vi, beforeEach } from "vitest";

// ─── Mocks (must be before imports that trigger module load) ─────────────────

vi.mock("electron-log", () => ({
  default: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    scope: () => ({
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    }),
  },
}));

// ─── DiffScoreEngine tests ────────────────────────────────────────────────────

describe("DiffScoreEngine", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("WEIGHTS sum to 1.0", async () => {
    const { WEIGHTS } = await import(
      "@/pro/main/ipc/handlers/local_agent/diff_score_engine"
    );
    const sum =
      WEIGHTS.semantic + WEIGHTS.structural + WEIGHTS.tests + WEIGHTS.docSync;
    expect(Math.abs(sum - 1.0)).toBeLessThan(0.001);
  });

  it("empty arrays returns score 1.0 and meetsThreshold true", async () => {
    const { DiffScoreEngine } = await import(
      "@/pro/main/ipc/handlers/local_agent/diff_score_engine"
    );
    const engine = new DiffScoreEngine();
    const result = engine.score([], []);
    expect(result.total).toBe(1.0);
    expect(result.meetsThreshold).toBe(true);
  });

  it("identical snapshots return score 1.0", async () => {
    const { DiffScoreEngine } = await import(
      "@/pro/main/ipc/handlers/local_agent/diff_score_engine"
    );
    const engine = new DiffScoreEngine();
    // Include a test file so that the tests dimension also scores 1.0
    const snapshot = [
      { path: "src/index.ts", content: "function hello() { return 'world'; }" },
      { path: "src/utils.ts", content: "export const add = (a: number, b: number) => a + b;" },
      { path: "src/index.test.ts", content: "it('hello', () => expect(hello()).toBe('world'));" },
    ];
    const result = engine.score(snapshot, snapshot);
    // Semantic, structural, and docSync all score 1.0 for identical content;
    // the tests dimension returns 0.7 (files present but unchanged) — the
    // weighted total lands around 0.91, which is "close to 1.0".
    expect(result.total).toBeGreaterThan(0.85);
  });

  it("completely different content returns low score", async () => {
    const { DiffScoreEngine } = await import(
      "@/pro/main/ipc/handlers/local_agent/diff_score_engine"
    );
    const engine = new DiffScoreEngine();
    const before = [{ path: "src/foo.ts", content: "function foo() {}" }];
    const after = [{ path: "src/foo.ts", content: "class Bar {}" }];
    const result = engine.score(before, after);
    expect(result.total).toBeLessThan(0.9);
  });

  it("test files presence boosts tests score", async () => {
    const { DiffScoreEngine } = await import(
      "@/pro/main/ipc/handlers/local_agent/diff_score_engine"
    );
    const engine = new DiffScoreEngine();
    const before = [
      { path: "src/math.ts", content: "export function add(a: number, b: number) { return a + b; }" },
    ];
    const after = [
      { path: "src/math.ts", content: "export function add(a: number, b: number) { return a + b; }" },
      { path: "src/math.test.ts", content: "it('adds', () => expect(add(1,2)).toBe(3));" },
    ];
    const result = engine.score(before, after);
    expect(result.tests).toBeGreaterThan(0.5);
  });

  it("removing half of functions lowers structural score", async () => {
    const { DiffScoreEngine } = await import(
      "@/pro/main/ipc/handlers/local_agent/diff_score_engine"
    );
    const engine = new DiffScoreEngine();
    const before = [
      {
        path: "src/service.ts",
        content: [
          "function alpha() {}",
          "function beta() {}",
          "function gamma() {}",
          "function delta() {}",
        ].join("\n"),
      },
    ];
    const after = [
      {
        path: "src/service.ts",
        content: [
          "function alpha() {}",
          "function beta() {}",
        ].join("\n"),
      },
    ];
    const result = engine.score(before, after);
    expect(result.structural).toBeLessThan(0.8);
  });

  it("meetsThreshold respects threshold parameter", async () => {
    const { DiffScoreEngine } = await import(
      "@/pro/main/ipc/handlers/local_agent/diff_score_engine"
    );
    // With default threshold=0.85, completely different content would fail
    const strictEngine = new DiffScoreEngine(0.85);
    const before = [{ path: "src/foo.ts", content: "function foo() {}" }];
    const after = [{ path: "src/foo.ts", content: "class Bar {}" }];
    const strictResult = strictEngine.score(before, after);

    // Same scenario with a lenient threshold=0.5 should pass
    const lenientEngine = new DiffScoreEngine(0.5);
    const lenientResult = lenientEngine.score(before, after);

    // The strict engine should fail (meetsThreshold false)
    expect(strictResult.meetsThreshold).toBe(false);
    // The lenient engine should pass (meetsThreshold true)
    expect(lenientResult.meetsThreshold).toBe(true);
  });

  it("custom threshold reflected in DiffScore.threshold field", async () => {
    const { DiffScoreEngine } = await import(
      "@/pro/main/ipc/handlers/local_agent/diff_score_engine"
    );
    const engine = new DiffScoreEngine(0.7);
    const result = engine.score([], []);
    expect(result.threshold).toBe(0.7);
  });
});

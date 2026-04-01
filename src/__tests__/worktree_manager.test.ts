import { describe, it, expect, vi, beforeEach } from "vitest";

// ─── Mocks (must be before imports that trigger module load) ─────────────────

vi.mock("electron-log", () => ({
  default: {
    scope: () => ({
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    }),
  },
}));

// ─── BudgetGuard tests (pure logic — no I/O) ─────────────────────────────────

describe("BudgetGuard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("checkSync allows when under limit", async () => {
    const { BudgetGuard } = await import(
      "@/pro/main/ipc/handlers/local_agent/budget_guard"
    );
    const guard = new BudgetGuard(null, 10);
    const result = guard.checkSync();
    expect(result.allowed).toBe(true);
    expect(result.dailyUsageUSD).toBe(0);
  });

  it("checkSync blocks when global kill switch is active", async () => {
    const { BudgetGuard } = await import(
      "@/pro/main/ipc/handlers/local_agent/budget_guard"
    );
    const guard = new BudgetGuard(null, 10);
    guard.updateLocalCache(0, true);
    const result = guard.checkSync();
    expect(result.allowed).toBe(false);
    expect(result.isKillSwitchActive).toBe(true);
    expect(result.reason).toContain("kill switch");
  });

  it("checkSync blocks when daily limit exceeded", async () => {
    const { BudgetGuard } = await import(
      "@/pro/main/ipc/handlers/local_agent/budget_guard"
    );
    const guard = new BudgetGuard(null, 5);
    guard.updateLocalCache(6, false);
    const result = guard.checkSync();
    expect(result.allowed).toBe(false);
    expect(result.reason).toContain("Daily budget exceeded");
  });

  it("checkSync allows when exactly at zero usage", async () => {
    const { BudgetGuard } = await import(
      "@/pro/main/ipc/handlers/local_agent/budget_guard"
    );
    const guard = new BudgetGuard(null, 10);
    guard.updateLocalCache(0, false);
    expect(guard.checkSync().allowed).toBe(true);
  });

  it("updateLocalCache updates both fields atomically", async () => {
    const { BudgetGuard } = await import(
      "@/pro/main/ipc/handlers/local_agent/budget_guard"
    );
    const guard = new BudgetGuard(null, 10);
    guard.updateLocalCache(3.5, false);
    const result = guard.checkSync();
    expect(result.dailyUsageUSD).toBe(3.5);
    expect(result.dailyLimitUSD).toBe(10);
    expect(result.allowed).toBe(true);
  });

  it("checkAsync falls back to checkSync when redis is null", async () => {
    const { BudgetGuard } = await import(
      "@/pro/main/ipc/handlers/local_agent/budget_guard"
    );
    const guard = new BudgetGuard(null, 10);
    const result = await guard.checkAsync();
    expect(result.allowed).toBe(true);
  });

  it("recordCost accumulates usage in memory when redis is null", async () => {
    const { BudgetGuard } = await import(
      "@/pro/main/ipc/handlers/local_agent/budget_guard"
    );
    const guard = new BudgetGuard(null, 10);
    await guard.recordCost(2.5);
    await guard.recordCost(1.0);
    expect(guard.checkSync().dailyUsageUSD).toBeCloseTo(3.5);
  });

  it("recordCost blocks further calls when cost exceeds limit", async () => {
    const { BudgetGuard } = await import(
      "@/pro/main/ipc/handlers/local_agent/budget_guard"
    );
    const guard = new BudgetGuard(null, 5);
    await guard.recordCost(5.1);
    expect(guard.checkSync().allowed).toBe(false);
  });
});

// ─── WorktreeManager — path logic only (no fs/git I/O) ──────────────────────

describe("WorktreeManager (abort guard)", () => {
  it("rejects immediately if AbortSignal is already aborted", async () => {
    const { WorktreeManager } = await import(
      "@/pro/main/ipc/handlers/local_agent/worktree_manager"
    );
    const manager = new WorktreeManager(null);
    const controller = new AbortController();
    controller.abort();
    await expect(
      manager.createWorktree("/some/path", "cycle-001", controller.signal),
    ).rejects.toThrow("Aborted");
  });
});

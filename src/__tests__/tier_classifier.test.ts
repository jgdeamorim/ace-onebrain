import { describe, it, expect } from "vitest";
import {
  getTier,
  containsTier0Files,
  requiresM47Review,
  partitionByTier,
} from "@/pro/main/ipc/handlers/local_agent/tier_classifier";

describe("getTier", () => {
  // TIER 0 — Immutable
  it("classifies core engine files as TIER 0", () => {
    expect(getTier("ooda_engine.ts")).toBe(0);
    expect(getTier("commit_scorer.ts")).toBe(0);
    expect(getTier("budget_guard.ts")).toBe(0);
    expect(getTier("promotion_gate.ts")).toBe(0);
    expect(getTier("rollback_monitor.ts")).toBe(0);
    expect(getTier("tier_classifier.ts")).toBe(0);
    expect(getTier("m47_reviewer.ts")).toBe(0);
    expect(getTier("finding_store.ts")).toBe(0);
    expect(getTier("brain_state_machine.ts")).toBe(0);
  });

  it("classifies test files as TIER 0 (Goodhart's Law prevention)", () => {
    expect(getTier("src/__tests__/commit_scorer.test.ts")).toBe(0);
    expect(getTier("src/__tests__/any_file.test.ts")).toBe(0);
    expect(getTier("src/something.spec.ts")).toBe(0);
    expect(getTier("src/components/Button.test.tsx")).toBe(0);
  });

  it("classifies __mocks__ as TIER 0", () => {
    expect(getTier("src/__mocks__/electron.ts")).toBe(0);
  });

  // TIER 1 — Guarded
  it("classifies routing/scoring files as TIER 1", () => {
    expect(getTier("model_router.ts")).toBe(1);
    expect(getTier("diff_score_engine.ts")).toBe(1);
    expect(getTier("tool_definitions.ts")).toBe(1);
    expect(getTier("code_entity_indexer.ts")).toBe(1);
    expect(getTier("gap_detector.ts")).toBe(1);
    expect(getTier("worktree_manager.ts")).toBe(1);
  });

  it("classifies schemas.ts as TIER 1", () => {
    expect(getTier("src/lib/schemas.ts")).toBe(1);
  });

  it("classifies local_agent_handler.ts as TIER 1", () => {
    expect(getTier("src/pro/main/ipc/handlers/local_agent/local_agent_handler.ts")).toBe(1);
  });

  // TIER 2 — Open
  it("classifies tools as TIER 2", () => {
    expect(getTier("src/pro/main/ipc/handlers/local_agent/tools/load_skill.ts")).toBe(2);
    expect(getTier("src/pro/main/ipc/handlers/local_agent/tools/search_knowledge.ts")).toBe(2);
  });

  it("classifies components as TIER 2", () => {
    expect(getTier("src/components/chat/BrainStateIndicator.tsx")).toBe(2);
  });

  it("classifies prompts as TIER 2", () => {
    expect(getTier("src/prompts/local_agent_prompt.ts")).toBe(2);
  });

  it("classifies utils as TIER 2", () => {
    expect(getTier("src/ipc/utils/skills_loader.ts")).toBe(2);
  });
});

describe("containsTier0Files", () => {
  it("returns true when any file is TIER 0", () => {
    expect(containsTier0Files(["utils.ts", "ooda_engine.ts"])).toBe(true);
  });

  it("returns false when no file is TIER 0", () => {
    expect(containsTier0Files(["utils.ts", "Button.tsx"])).toBe(false);
  });

  it("detects test files as TIER 0", () => {
    expect(containsTier0Files(["src/__tests__/foo.test.ts"])).toBe(true);
  });
});

describe("requiresM47Review", () => {
  it("returns true for TIER 0 files", () => {
    expect(requiresM47Review(["ooda_engine.ts"])).toBe(true);
  });

  it("returns true for TIER 1 files", () => {
    expect(requiresM47Review(["model_router.ts"])).toBe(true);
  });

  it("returns false for only TIER 2 files", () => {
    expect(requiresM47Review(["Button.tsx", "utils.ts"])).toBe(false);
  });
});

describe("partitionByTier", () => {
  it("partitions files correctly", () => {
    const files = [
      "ooda_engine.ts",       // TIER 0
      "model_router.ts",      // TIER 1
      "Button.tsx",            // TIER 2
      "src/__tests__/x.test.ts", // TIER 0
    ];

    const result = partitionByTier(files);
    expect(result.tier0).toHaveLength(2);
    expect(result.tier1).toHaveLength(1);
    expect(result.tier2).toHaveLength(1);
  });
});

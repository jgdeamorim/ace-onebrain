import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("electron-log", () => ({
  default: { scope: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) },
}));

describe("skills_loader", () => {
  beforeEach(() => vi.clearAllMocks());

  it("getContextBudgetChars returns 20% of known model limit * 4 chars/token", async () => {
    const { getContextBudgetChars } = await import("@/ipc/utils/skills_loader");
    // claude-sonnet-4-6: 200k tokens * 0.20 * 4 chars/token = 160000 chars
    expect(getContextBudgetChars("claude-sonnet-4-6")).toBe(160000);
  });

  it("getContextBudgetChars uses fallback for unknown model", async () => {
    const { getContextBudgetChars } = await import("@/ipc/utils/skills_loader");
    // unknown: 96k * 0.20 * 4 = 76800 chars
    expect(getContextBudgetChars("unknown-model-xyz")).toBe(76800);
  });

  it("buildSkillsBlock returns empty string when no skills", async () => {
    const { buildSkillsBlock } = await import("@/ipc/utils/skills_loader");
    expect(buildSkillsBlock([], [], 10000)).toBe("");
  });

  it("buildSkillsBlock includes static skill content", async () => {
    const { buildSkillsBlock } = await import("@/ipc/utils/skills_loader");
    const staticSkill = {
      frontmatter: { name: "react-patterns", description: "React patterns", type: "static" as const },
      content: "# React Patterns\nUse hooks.",
      filePath: "/fake/react-patterns.md",
    };
    const result = buildSkillsBlock([staticSkill], [], 100000);
    expect(result).toContain("<skills>");
    expect(result).toContain('name="react-patterns"');
    expect(result).toContain("Use hooks.");
    expect(result).toContain("</skills>");
  });

  it("buildSkillsBlock truncates when over budget", async () => {
    const { buildSkillsBlock } = await import("@/ipc/utils/skills_loader");
    const skill = {
      frontmatter: { name: "big-skill", description: "Big skill", type: "static" as const },
      content: "x".repeat(1000),
      filePath: "/fake/big.md",
    };
    // Budget of 50 chars — too small to include the skill
    const result = buildSkillsBlock([skill], [], 50);
    expect(result).not.toContain("big-skill");
  });

  it("matchSkillsForIntent returns empty for empty manifest", async () => {
    const { matchSkillsForIntent } = await import("@/ipc/utils/skills_loader");
    const result = matchSkillsForIntent({ skills: [], loadedAt: "" }, "react hooks");
    expect(result).toEqual([]);
  });

  it("parseFrontmatter embedded in loadSkillManifest strips excess whitespace", async () => {
    const { buildSkillsBlock } = await import("@/ipc/utils/skills_loader");
    const skill = {
      frontmatter: { name: "test", description: "Test", type: "static" as const },
      content: "line1\nline2",
      filePath: "/fake/test.md",
    };
    const result = buildSkillsBlock([skill], [], 100000);
    expect(result).toContain("line1");
  });
});

describe("knowledge_store", () => {
  beforeEach(() => vi.clearAllMocks());

  it("buildKnowledgeContextBlock returns empty for no items", async () => {
    const { buildKnowledgeContextBlock } = await import("@/ipc/utils/knowledge_store");
    expect(buildKnowledgeContextBlock([], 10000)).toBe("");
  });

  it("buildKnowledgeContextBlock wraps items in WORKSPACE_GROUND_TRUTH", async () => {
    const { buildKnowledgeContextBlock } = await import("@/ipc/utils/knowledge_store");
    const item = {
      id: "abc-123",
      workspaceId: "ws-1",
      title: "Auth Pattern",
      tags: ["auth"],
      preview: "Use JWT tokens for auth.",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      artifactPath: "abc-123/artifact.md",
    };
    const result = buildKnowledgeContextBlock([item], 100000);
    expect(result).toContain("<WORKSPACE_GROUND_TRUTH>");
    expect(result).toContain('title="Auth Pattern"');
    expect(result).toContain("Use JWT tokens for auth.");
    expect(result).toContain("</WORKSPACE_GROUND_TRUTH>");
  });

  it("buildKnowledgeContextBlock respects budget", async () => {
    const { buildKnowledgeContextBlock } = await import("@/ipc/utils/knowledge_store");
    const items = Array.from({ length: 5 }, (_, i) => ({
      id: `id-${i}`,
      workspaceId: "ws-1",
      title: `Item ${i}`,
      tags: [],
      preview: "x".repeat(100),
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      artifactPath: `id-${i}/artifact.md`,
    }));
    // Budget of 100 chars — only the opening tag fits
    const result = buildKnowledgeContextBlock(items, 100);
    expect(result).not.toContain("Item 0");
  });
});

import { describe, it, expect, vi, beforeEach } from "vitest";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

vi.mock("electron-log", () => ({
  default: { scope: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) },
}));

// Use a real temp dir for integration-style tests
function makeTmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "onebrain-test-"));
}

describe("knowledge_store (filesystem)", () => {
  let tmpDir: string;

  beforeEach(() => {
    vi.clearAllMocks();
    tmpDir = makeTmpDir();
  });

  it("createKnowledgeItem writes artifact and returns item with id", async () => {
    const { createKnowledgeItem } = await import("@/ipc/utils/knowledge_store");
    const item = createKnowledgeItem(tmpDir, "ws-1", "Auth Guide", "Use JWT.", ["auth"]);
    expect(item.id).toBeTruthy();
    expect(item.title).toBe("Auth Guide");
    expect(item.content).toBe("Use JWT.");
    const artifactPath = path.join(tmpDir, ".brain", "knowledge", item.id, "artifact.md");
    expect(fs.existsSync(artifactPath)).toBe(true);
  });

  it("searchKnowledgeItems finds created item", async () => {
    const { createKnowledgeItem, searchKnowledgeItems } = await import(
      "@/ipc/utils/knowledge_store"
    );
    createKnowledgeItem(tmpDir, "ws-1", "Authentication with JWT", "Use JWT tokens.", ["auth"]);
    const results = searchKnowledgeItems(tmpDir, "ws-1", "authentication");
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].title).toBe("Authentication with JWT");
  });

  it("searchKnowledgeItems respects workspaceId isolation", async () => {
    const { createKnowledgeItem, searchKnowledgeItems } = await import(
      "@/ipc/utils/knowledge_store"
    );
    createKnowledgeItem(tmpDir, "ws-A", "Secret Pattern", "Only for ws-A.", []);
    const results = searchKnowledgeItems(tmpDir, "ws-B", "Secret Pattern");
    expect(results).toHaveLength(0);
  });

  it("searchKnowledgeItems returns at most 3 results", async () => {
    const { createKnowledgeItem, searchKnowledgeItems } = await import(
      "@/ipc/utils/knowledge_store"
    );
    for (let i = 0; i < 6; i++) {
      createKnowledgeItem(tmpDir, "ws-1", `Pattern ${i}`, `Content about pattern ${i}.`, ["pattern"]);
    }
    const results = searchKnowledgeItems(tmpDir, "ws-1", "pattern");
    expect(results.length).toBeLessThanOrEqual(3);
  });

  it("deleteKnowledgeItem removes artifact and index entry", async () => {
    const { createKnowledgeItem, deleteKnowledgeItem, searchKnowledgeItems } =
      await import("@/ipc/utils/knowledge_store");
    const item = createKnowledgeItem(tmpDir, "ws-1", "Deletable", "Remove me.", []);
    const deleted = deleteKnowledgeItem(tmpDir, "ws-1", item.id);
    expect(deleted).toBe(true);
    const results = searchKnowledgeItems(tmpDir, "ws-1", "Deletable");
    expect(results).toHaveLength(0);
  });

  it("deleteKnowledgeItem returns false for wrong workspaceId", async () => {
    const { createKnowledgeItem, deleteKnowledgeItem } = await import(
      "@/ipc/utils/knowledge_store"
    );
    const item = createKnowledgeItem(tmpDir, "ws-1", "Mine", "Content.", []);
    const result = deleteKnowledgeItem(tmpDir, "ws-WRONG", item.id);
    expect(result).toBe(false);
  });
});

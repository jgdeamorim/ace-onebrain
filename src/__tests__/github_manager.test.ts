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

import { formatFindingsAsComment } from "@/pro/main/ipc/handlers/local_agent/github_manager";

describe("formatFindingsAsComment", () => {
  it("formats empty findings", () => {
    const comment = formatFindingsAsComment([], "cycle-001");
    expect(comment).toContain("No issues found");
    expect(comment).toContain("cycle-001");
    expect(comment).toContain("OneBrain");
  });

  it("formats multiple findings with severity icons", () => {
    const findings = [
      {
        severity: "critical",
        title: "SQL Injection",
        description: "User input unsanitized",
        suggestion: "Use parameterized queries",
        file: "auth.ts",
      },
      {
        severity: "medium",
        title: "Missing index",
        description: "Slow query",
        suggestion: "Add index",
      },
    ];

    const comment = formatFindingsAsComment(findings, "cycle-002");
    expect(comment).toContain("2 finding(s)");
    expect(comment).toContain("🔴");  // critical icon
    expect(comment).toContain("🟡");  // medium icon
    expect(comment).toContain("SQL Injection");
    expect(comment).toContain("`auth.ts`");
    expect(comment).toContain("Add index");
  });

  it("handles all severity levels", () => {
    const severities = ["critical", "high", "medium", "low", "info"];
    for (const sev of severities) {
      const comment = formatFindingsAsComment(
        [{ severity: sev, title: "Test", description: "desc", suggestion: "fix" }],
        "test",
      );
      expect(comment).toContain(sev.toUpperCase());
    }
  });

  it("includes file path when present", () => {
    const comment = formatFindingsAsComment(
      [{ severity: "high", title: "Issue", description: "d", suggestion: "s", file: "src/main.ts" }],
      "cycle",
    );
    expect(comment).toContain("`src/main.ts`");
  });

  it("omits file path when absent", () => {
    const comment = formatFindingsAsComment(
      [{ severity: "low", title: "Issue", description: "d", suggestion: "s" }],
      "cycle",
    );
    expect(comment).not.toContain("📁");
  });
});

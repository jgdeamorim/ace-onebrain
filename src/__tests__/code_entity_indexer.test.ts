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

import { extractEntities } from "@/pro/main/ipc/handlers/local_agent/code_entity_indexer";

const SAMPLE_TS = `
import { z } from "zod";
import redis from "redis";

export const MAX_RETRIES = 3;

export function login(username: string, password: string): boolean {
  if (!username || !password) {
    return false;
  }
  for (let i = 0; i < MAX_RETRIES; i++) {
    if (tryAuth(username, password)) {
      return true;
    }
  }
  return false;
}

export class AuthService {
  validate(): boolean { return true; }
  refresh(): void {}
}

export interface UserProfile {
  id: string;
  name: string;
  email: string;
}

export type Role = "admin" | "user";

export enum Status {
  Active,
  Inactive,
  Suspended,
}

const helper = () => {
  return 42;
};

export const fetchData = (url: string) => {
  return fetch(url);
};
`;

describe("extractEntities — TypeScript Compiler API parser", () => {
  const entities = extractEntities("src/auth.ts", SAMPLE_TS, "abc123hash", "HEAD123");

  it("extracts function declarations", () => {
    const login = entities.find((e) => e.name === "login");
    expect(login).toBeDefined();
    expect(login!.type).toBe("function");
    expect(login!.exported).toBe(true);
    expect(login!.parameters).toEqual(["username", "password"]);
    expect(login!.file).toBe("src/auth.ts");
    expect(login!.fileHash).toBe("abc123hash");
    expect(login!.headSha).toBe("HEAD123");
  });

  it("extracts classes with methods", () => {
    const auth = entities.find((e) => e.name === "AuthService");
    expect(auth).toBeDefined();
    expect(auth!.type).toBe("class");
    expect(auth!.exported).toBe(true);
    // parameters for classes = method names
    expect(auth!.parameters).toContain("validate");
    expect(auth!.parameters).toContain("refresh");
  });

  it("extracts interfaces with members", () => {
    const profile = entities.find((e) => e.name === "UserProfile");
    expect(profile).toBeDefined();
    expect(profile!.type).toBe("interface");
    expect(profile!.parameters).toContain("id");
    expect(profile!.parameters).toContain("name");
    expect(profile!.parameters).toContain("email");
  });

  it("extracts type aliases", () => {
    const role = entities.find((e) => e.name === "Role");
    expect(role).toBeDefined();
    expect(role!.type).toBe("type");
    expect(role!.exported).toBe(true);
  });

  it("extracts enums with members", () => {
    const status = entities.find((e) => e.name === "Status");
    expect(status).toBeDefined();
    expect(status!.type).toBe("enum");
    expect(status!.parameters).toContain("Active");
    expect(status!.parameters).toContain("Inactive");
    expect(status!.parameters).toContain("Suspended");
  });

  it("extracts exported arrow functions", () => {
    const fetchFn = entities.find((e) => e.name === "fetchData");
    expect(fetchFn).toBeDefined();
    expect(fetchFn!.type).toBe("function");
    expect(fetchFn!.exported).toBe(true);
    expect(fetchFn!.parameters).toEqual(["url"]);
  });

  it("extracts non-exported arrow functions", () => {
    const helper = entities.find((e) => e.name === "helper");
    expect(helper).toBeDefined();
    expect(helper!.type).toBe("function");
    expect(helper!.exported).toBe(false);
  });

  it("captures dependencies from imports", () => {
    const login = entities.find((e) => e.name === "login");
    expect(login!.dependencies).toContain("zod");
    expect(login!.dependencies).toContain("redis");
  });

  it("computes complexity > 0 for functions with control flow", () => {
    const login = entities.find((e) => e.name === "login");
    expect(login!.complexity).toBeGreaterThan(0);
  });

  it("computes complexity 0 for interfaces and types", () => {
    const profile = entities.find((e) => e.name === "UserProfile");
    expect(profile!.complexity).toBe(0);
    const role = entities.find((e) => e.name === "Role");
    expect(role!.complexity).toBe(0);
  });

  it("generates deterministic entityId", () => {
    const login = entities.find((e) => e.name === "login");
    // Same fileHash + name → same UUID
    expect(login!.entityId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    // Running again should produce the same ID
    const entities2 = extractEntities("src/auth.ts", SAMPLE_TS, "abc123hash", "HEAD123");
    const login2 = entities2.find((e) => e.name === "login");
    expect(login2!.entityId).toBe(login!.entityId);
  });

  it("generates signature for embedding", () => {
    const login = entities.find((e) => e.name === "login");
    expect(login!.signature).toContain("function login");
    expect(login!.signature).toContain("src/auth.ts");
  });

  it("captures line numbers", () => {
    const login = entities.find((e) => e.name === "login");
    expect(login!.startLine).toBeGreaterThan(0);
    expect(login!.endLine).toBeGreaterThanOrEqual(login!.startLine);
    expect(login!.lineCount).toBeGreaterThan(0);
  });
});

describe("extractEntities — edge cases", () => {
  it("handles empty file", () => {
    const entities = extractEntities("empty.ts", "", "hash", "sha");
    expect(entities).toEqual([]);
  });

  it("handles file with only imports", () => {
    const code = `import { foo } from "bar";\nimport baz from "qux";`;
    const entities = extractEntities("imports.ts", code, "hash", "sha");
    expect(entities).toEqual([]);
  });

  it("handles syntax errors gracefully", () => {
    const broken = `export function broken( { return; }`;
    // Should not throw — TS parser is lenient
    const entities = extractEntities("broken.ts", broken, "hash", "sha");
    expect(Array.isArray(entities)).toBe(true);
  });

  it("handles TSX files", () => {
    const tsx = `
      import React from "react";
      export const Button = (props: { label: string }) => {
        return <button>{props.label}</button>;
      };
    `;
    const entities = extractEntities("Button.tsx", tsx, "hash", "sha");
    const btn = entities.find((e) => e.name === "Button");
    expect(btn).toBeDefined();
    expect(btn!.type).toBe("function");
  });
});

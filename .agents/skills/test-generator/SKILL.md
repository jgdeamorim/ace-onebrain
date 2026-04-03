---
name: test-generator
description: Generates unit and integration tests for a given file or function, with realistic mocks
type: contextual
priority: 7
triggers:
  - test
  - coverage
  - spec
  - vitest
  - jest
  - unit test
---

## Objetivo

Generate a comprehensive test suite for the target file or function. Tests should cover:
happy path, edge cases, error paths, and boundary conditions. Mocks should be minimal
and realistic — prefer testing actual behaviour over implementation details.

## Quando usar

- When the user asks to add tests for a file or function
- When `coverage` or `test` keywords appear in the prompt
- Before marking a feature as complete in a PR
- When a bug is fixed — add a regression test

## Como executar

1. Read the target file/function fully to understand inputs, outputs, and side effects
2. Identify the testing framework in use (check `package.json` — vitest, jest, etc.)
3. Identify existing test patterns (`*.test.ts`, `*.spec.ts`) in adjacent files
4. Write tests in the same style and location as existing tests
5. For each public export: at minimum one happy path + one error/edge case
6. Mock external dependencies (HTTP, filesystem, database) at the boundary, not internally
7. Ensure tests are deterministic — no `Date.now()`, no random without seed

## Output esperado

```typescript
// <filename>.test.ts
import { describe, it, expect, vi } from "vitest";
import { <exports> } from "./<filename>";

describe("<module name>", () => {
  describe("<function name>", () => {
    it("returns expected value for valid input", () => {
      // arrange
      // act
      // assert
    });

    it("throws on invalid input", () => {
      expect(() => <fn>(null)).toThrow("<expected message>");
    });
  });
});
```

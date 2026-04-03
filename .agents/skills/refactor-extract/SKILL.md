---
name: refactor-extract
description: Extracts duplicated logic into reusable functions, components, or modules with minimal diff
type: manual
priority: 5
triggers:
  - extract
  - refactor
  - duplicate
  - DRY
  - shared
---

## Objetivo

Identify duplicated code blocks or logic scattered across files and extract them into
well-named, reusable abstractions (functions, hooks, utilities, or components).
The goal is a minimal, targeted diff that does not change external behaviour.

## Quando usar

- When the user highlights duplicated code ("this same pattern is in 3 places")
- When the user asks to "extract" or "refactor" a block
- When preparing code for PR — reducing review surface area
- When adding a feature would require copy-pasting existing logic

## Como executar

1. Identify the canonical version of the duplicated logic (most complete / most tested)
2. Determine the right abstraction level: utility function, hook, component, or class method
3. Name the extraction clearly (verb + noun: `formatCurrency`, `useSocketStatus`)
4. Create the extracted unit in the appropriate file (`src/lib/`, `src/hooks/`, etc.)
5. Replace all call sites with the new abstraction — one at a time to avoid regressions
6. Verify no external interface changes (same inputs/outputs)
7. Run `tsc --noEmit` to confirm no type errors introduced

## Output esperado

```
## Refactor Plan — Extract <name>

### New abstraction
File: src/lib/<filename>.ts
```typescript
export function <name>(<params>): <return> {
  // extracted logic
}
```

### Call sites updated
- src/components/A.tsx line 42: replaced with <name>(...)
- src/hooks/useB.ts line 17: replaced with <name>(...)

### Verification
- [ ] tsc --noEmit passes
- [ ] Behaviour identical to original
```

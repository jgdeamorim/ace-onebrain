---
name: doc-writer
description: Generates JSDoc/TSDoc comments for TypeScript exports — functions, classes, interfaces, and types
type: manual
priority: 4
triggers:
  - doc
  - jsdoc
  - tsdoc
  - comment
  - documentation
  - undocumented
---

## Objetivo

Generate accurate, concise TSDoc/JSDoc comments for TypeScript exports. Documentation
should describe intent (not implementation), parameters, return values, thrown errors,
and usage examples where non-obvious. Do not add noise — skip trivial getters.

## Quando usar

- When the user asks to document a file, function, or module
- When adding new public APIs (Tauri commands, exported hooks, utility functions)
- Before creating a PR that introduces new public exports
- When refactoring — update stale comments to reflect new behaviour

## Como executar

1. Read the target file/function signature, body, and call sites
2. Identify: purpose, parameters (name + type + constraints), return type, side effects
3. Note any thrown errors or async rejection reasons
4. Write TSDoc `/** */` blocks using `@param`, `@returns`, `@throws`, `@example`
5. For React components: document props interface, not the component function itself
6. Keep descriptions to 1-2 sentences — prefer clarity over completeness
7. Do NOT document obvious things (`id: string — the ID`)

## Output esperado

```typescript
/**
 * Fetches the current ACE gateway health status.
 *
 * Returns a JSON string with `{ status, mode }` fields.
 * In standalone mode (no `ACE_GATEWAY_URL` set), returns a stub response
 * without making a network request.
 *
 * @returns Serialised JSON health response from the gateway.
 * @throws `string` if the gateway returns a non-2xx status.
 *
 * @example
 * const health = JSON.parse(await ace_health());
 * console.log(health.status); // "ok" | "standalone"
 */
export async function ace_health(): Promise<string> { ... }
```

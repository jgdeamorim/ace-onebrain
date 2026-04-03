---
name: code-review
description: Analyses diffs and code changes against quality and security standards, suggests targeted fixes
type: contextual
priority: 8
triggers:
  - review
  - PR
  - diff
  - LGTM
  - code quality
---

## Objetivo

Perform a thorough code review of the provided diff or file, checking for correctness,
security vulnerabilities (OWASP Top 10), performance regressions, and architectural
consistency with the existing codebase.

Report findings by severity (critical / high / medium / low) with file references and
line numbers where possible. Suggest concrete fixes, not just vague warnings.

## Quando usar

- When the user asks for a review of a PR, commit, or file
- When the user pastes code and asks "would this work?" or "is this safe?"
- When `@PR`, `@diff`, or `review` keywords appear in the prompt
- Before merging any code into the main branch

## Como executar

1. Read the diff or target file fully before commenting
2. Check for: injection risks, missing error handling, untested edge cases, hardcoded secrets
3. Check for: N+1 queries, missing memoisation in hot paths, unbounded loops
4. Verify the change is consistent with existing patterns in adjacent files
5. Group findings by severity; critical issues first
6. For each finding: state the problem, explain the risk, provide a fix snippet

## Output esperado

```
## Code Review — <filename or PR title>

### Critical
- [ ] <issue> (line X): <explanation> → Fix: <snippet>

### High
- [ ] <issue>

### Medium / Low
- [ ] <issue>

### Summary
<overall assessment in 2-3 sentences>
```

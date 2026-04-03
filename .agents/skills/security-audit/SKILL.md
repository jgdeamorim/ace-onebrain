---
name: security-audit
description: Performs lightweight SAST — detects XSS, injection, secrets exposure, and OWASP Top 10 risks
type: static
priority: 9
triggers:
  - security
  - audit
  - SAST
  - vulnerability
  - XSS
  - injection
  - secret
---

## Objetivo

Perform a lightweight static application security test (SAST) on the provided code.
Detect common vulnerability classes: XSS, SQL/NoSQL/command injection, hardcoded
secrets, insecure deserialization, missing input validation, and path traversal.

This skill runs as a **static** skill — always injected into the system prompt when
security-sensitive code is being reviewed, regardless of user keywords.

## Quando usar

- Always active (type: static) — injected for every agent cycle
- Escalate immediately on: hardcoded API keys, tokens, passwords in source
- Escalate on: raw SQL with user input, `eval()`, `child_process.exec()` with user data
- Escalate on: missing Content-Security-Policy, unescaped HTML output

## Como executar

1. Scan for secrets: regex patterns for `api_key`, `password`, `token`, `secret` in string literals
2. Scan for injection: `exec(`, `eval(`, `dangerouslySetInnerHTML`, raw SQL concatenation
3. Scan for path traversal: `../` in user-controlled inputs, missing path sanitisation
4. Scan for missing validation: Tauri commands/API endpoints accepting `String` without allowlist
5. Check auth: are destructive commands protected? Is the token header validated?
6. Report: file, line, pattern found, CWE reference, recommended fix

## Output esperado

```
## Security Audit — <scope>

### 🔴 Critical (block immediate)
- CWE-798 Hardcoded credential — src/config.ts:14
  Pattern: `API_KEY = "sk-..."` → Move to env var / Tauri secrets store

### 🟠 High
- CWE-78 Command injection risk — src/runner.ts:42
  Pattern: exec(`git ${userInput}`) → Use execFile with args array

### 🟡 Medium / Info
- Missing input validation on Tauri command `ace_restart_container`

### ✅ Passed
- No raw SQL found
- XSS: dangerouslySetInnerHTML not used
```

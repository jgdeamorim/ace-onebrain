# M47 Adversarial Review Workflow

## When to Run
- After completing each layer/phase
- Before advancing to next layer
- After security-sensitive changes

## Steps

1. **Prepare summary** — list what was implemented, decisions made, files changed
2. **Query M47** — via `mcp__antigravity__antigravity_query` or `m47_lb.py send`
3. **Ask specific questions** — security risks, architecture flaws, missing items
4. **Document findings** — table with severity, issue, action
5. **Fix CRITICAL and HIGH** before advancing
6. **Commit fixes** with M47 findings in commit message

## Model Selection
- Default: MODEL_PLACEHOLDER_M36 (Gemini 3.1 Pro Low — best quota)
- Fallback: MODEL_PLACEHOLDER_M47 (Gemini 3 Flash — quota limited)
- LB script: `/mnt/dados2/CODE-OSS/docs-antigravity/m47_lb.py`

## Example Query
```
Análise adversarial da Camada X do OneBrain Tauri.
O que foi feito: [lista]
Perguntas: [riscos, falhas, melhorias]
Resposta curta e focada.
```

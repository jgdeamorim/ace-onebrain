# MISSÃO ANTIGRAVITY — Ajustar EXECUTION-CHECKLIST.md (Fases 0, 1, 2)

## MODO: EXECUTION — editar arquivo diretamente

## ARQUIVO ALVO
`/mnt/dados2/CODE-OSS/EXECUTION-CHECKLIST.md`

## CONTEXTO
O checklist foi criado em 2026-04-03 e algumas fases avançaram fora de ordem.
Atualizar os itens pendentes das Fases 0 e 1 com diagnósticos reais.
Fase 2 já está 100% — não alterar.

## DADOS REAIS (capturados 2026-04-03 22:41 UTC)

vs1: load 0.30 (excelente), 20 containers UP healthy
vs2: load 1.58 (alto — WC workers), WC CPU por container:
- wc-order-router: 28.44%
- wc-signal-receiver: 28.76%
- wc-market-data: 28.43%
- wc-risk-engine: 27.67%
- wc-audit-logger: 20.66%
- wc-redis: 20.86% (267 keys, 143 com TTL)
- Sandboxes 1-8: idle (<0.1%)

## ITENS PARA ATUALIZAR

### FASE 0

Item 0.3.1 — Mudar de `[ ]` para `[x]`:
```
- [x] 0.3.1 — Causa identificada: 5 WC workers polling contínuo (~28% CPU cada). DRY_RUN=true mas polling ativo. Fix → Fase 6.1.1 (Pub/Sub)
```

Item 0.3.2 — Mudar de `[ ]` para `[-]`:
```
- [-] 0.3.2 — SKIP: reduzir intervalo não resolve. Fix correto é Pub/Sub (Fase 6.1.1)
```

Item 0.3.5 — Mudar de `[ ]` para `[x]`:
```
- [x] 0.3.5 — 🚪 CPU vs2 mapeada: 5 workers ~28% cada + redis ~21%. Load 1.58 aceitável (4-core). Fix → Fase 6
```

### FASE 1

Item 1.4.3 — Mudar de `[ ]` para `[x]`:
```
- [x] 1.4.3 — 267 keys (era 1152, GC OK). I/O causado por polling 5 WC workers. Fix → Fase 6.1.1
```

Item 1.4.4 — Mudar de `[ ]` para `[x]`:
```
- [x] 1.4.4 — 🚪 M47 verify: keys OK (267↓1152). I/O = polling WC (não patológico). Fix → Fase 6
```

### SESSION TRACKING

Adicionar estas linhas na tabela SESSION TRACKING:
```
| 6 | 2026-04-03 | Fase 5 | 12 | Governance engine + policies tab + ACE live data. M47 review 0.82→fixes. Commits: 8805e18, 4755653 |
| 7 | 2026-04-03 | Fase 0-1 adj | 5 | Checklist sync: WC CPU diagnosticado, Redis I/O mapeado, fix → Fase 6 |
```

## REGRAS
- Só alterar os 5 itens listados + session tracking
- NÃO alterar Fases 2, 3, 4, 5, 6 ou 7
- Manter formato exato do checklist
- Não inventar dados — usar os fornecidos acima

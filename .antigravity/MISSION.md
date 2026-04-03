# MISSÃO ANTIGRAVITY — Executar EXECUTION-CHECKLIST.md

## Contexto

Você (Antigravity/Gemini) está executando o plano de evolução do OneBrain + ACE. O Claude (OneBrain) criou o checklist e está monitorando. Você executa, salva, ingesta.

## Arquivos de referência

- **Checklist:** `/mnt/dados2/CODE-OSS/EXECUTION-CHECKLIST.md` — LER PRIMEIRO
- **Progresso:** `/mnt/dados2/CODE-OSS/.execution-progress.json`
- **Plano Mestre:** `/mnt/dados2/CODE-OSS/docs/ace-reports/PLANO-MESTRE-20260403.md`
- **Memória:** `/home/webforge/.claude/projects/-mnt-dados2-CODE-OSS/memory/`
- **Session History:** `/mnt/dados2/CODE-OSS/docs/ace-reports/session-history-20260403.md`

## Como acessar servidores (REGRA ABSOLUTA)

**SEMPRE CF Tunnel. NUNCA IP direto.**

```bash
# SSH (automático via CF tunnel + service token)
ssh vs1    # vs1 Brain/Control
ssh vs2    # vs2 Execution/Workers

# NUNCA usar:
# ssh root@161.97.177.38   ← PROIBIDO
# ssh root@144.91.78.133   ← PROIBIDO
```

## Como salvar progresso

```bash
# Marcar item como feito
python3 /mnt/dados2/CODE-OSS/scripts/ace-hooks/ace-execution-gate.py --mark 2.3.1

# Ingest no Qdrant (contexto para próxima sessão)
python3 /mnt/dados2/CODE-OSS/scripts/ace-hooks/ace-execution-gate.py --ingest "Descrição do que foi feito"

# Ver progresso
python3 /mnt/dados2/CODE-OSS/scripts/ace-hooks/ace-execution-gate.py --status
```

## Como fazer commits

```bash
cd "/mnt/dados2/CODE-OSS/ACE-BRAIN PANEL/OneBrain"
git add <arquivos específicos>
git commit -m "feat/fix/refactor: descrição concisa"
```

## Como atualizar checklist

Editar `/mnt/dados2/CODE-OSS/EXECUTION-CHECKLIST.md`:
- `[ ]` → `[x]` quando item concluído (com nota do que foi feito)
- Adicionar linha na tabela SESSION TRACKING

## Como acessar datastores

```bash
# Qdrant (HTTP REST via CF tunnel)
curl -s -H "CF-Access-Client-Id: 6268325674bf4ac6a8a840a833374ccc.access" \
  -H "CF-Access-Client-Secret: 05295e3ae17ab87390cfc80f9162748c484106cb8b8368a1b3a75dde33dac51b" \
  https://qdrant.progesta.com.br/collections

# MongoDB (via cloudflared TCP — serviço local ativo)
# localhost:27018 → CF tunnel → vs1:27020
python3 -c "from pymongo import MongoClient; c=MongoClient('mongodb://localhost:27018'); print(c.list_database_names())"

# Redis local (cache)
redis-cli -p 6379 PING

# Redis vs1 (via SSH)
ssh vs1 "docker exec ace-redis redis-cli -p 6379 DBSIZE"
```

## Regras

1. **LER o checklist** antes de qualquer ação
2. **Executar 1 item por vez**, verificar resultado, depois próximo
3. **TypeCheck obrigatório** após mudanças de código: `npx tsc --noEmit`
4. **Marcar + ingest** após cada grupo de items concluídos
5. **Commit** após cada sub-fase (2.3, 3.1, etc.)
6. **NUNCA IP direto** — sempre CF tunnel
7. **NUNCA docker system prune** — pode deletar volumes com dados
8. **Preservar DEPRECATED** em schemas.ts (backwards compat)

## O que executar AGORA

### Pendente Fase 2.3 — TODOs triage

1. Ler os 17 TODOs no código:
```bash
cd "/mnt/dados2/CODE-OSS/ACE-BRAIN PANEL/OneBrain"
grep -rn 'TODO' src/ --include="*.ts" --include="*.tsx" | grep -v node_modules | grep -v __test__
```

2. Classificar cada TODO: fix agora / fix sprint 7 / won't fix
3. Resolver TODOs críticos (ooda_engine Redis mutex se possível)
4. Atualizar checklist com resultado
5. Commit: "refactor: fase 2.3 — TODOs triage"

### Depois: Fase 3 — Sprint 7 Settings Redesign

Ver checklist items 3.1 a 3.7. Criar tabs, cards, ACE Control dashboard.

## Onde salvar memória

```bash
# Criar/atualizar memory files
# Path: /home/webforge/.claude/projects/-mnt-dados2-CODE-OSS/memory/
# Formato: frontmatter YAML + markdown content
# Atualizar MEMORY.md com nova entrada
```

## Monitoramento

O Claude está monitorando via:
- `git log` — commits que você fizer
- `EXECUTION-CHECKLIST.md` — items marcados
- `.execution-progress.json` — progresso numérico
- Qdrant — ingests que você fizer

# ADR-005: Git Worktree Pipeline — Isolamento por Agente + Blast Radius Sandbox

**Status:** Accepted  
**Date:** 2026-04-01  
**Sprint:** Cross-cutting (todos os sprints)

---

## Contexto

O sistema multi-modelo do OneBrain (Claude + OpenAI + Codex) precisa operar em paralelo sem que agentes concorrentes colidam no mesmo working directory. Sem isolamento:

- Claude escreve spec em `feat/planning-loop`
- OpenAI lê `main` para contexto — mas `main` pode estar desatualizado
- Codex valida em sandbox — mas contamina o branch ativo se falhar
- Resultado: serialização forçada ou conflitos de merge

Git Worktree resolve isso estruturalmente: múltiplos working directories do **mesmo repositório**, cada um em branch diferente, compartilhando um único objeto `.git`.

---

## Decisão

Cada ciclo de geração do OneBrain cria worktrees efêmeros por papel (planning, generation, validation, integration). Worktrees são descartados após merge ou falha. O estado de cada worktree ativo é rastreado no Redis.

---

## Estrutura de Worktrees

```
ace-onebrain/
├── .git/                          ← objeto git único compartilhado
├── (main)                         ← worktree principal — sempre estável
└── worktrees/
    ├── planning/<cycleId>/        ← Claude orquestra aqui
    ├── generation/<cycleId>/      ← OpenAI gera código + docs
    ├── validation/<cycleId>/      ← Codex valida (sandbox isolado)
    └── integration/<cycleId>/     ← merge candidate (se score > threshold)
```

**cycleId:** `<timestamp>-<chatId>-<requestId>` — único por ciclo de geração.

---

## Ciclo de Vida de um Worktree

```
1. OODA Decide → Claude cria spec em planning/<cycleId>
   git worktree add worktrees/planning/<cycleId> -b cycle/<cycleId>/planning

2. OpenAI gera em generation/<cycleId>
   git worktree add worktrees/generation/<cycleId> -b cycle/<cycleId>/generation

3. Codex valida em validation/<cycleId>
   git worktree add worktrees/validation/<cycleId> -b cycle/<cycleId>/validation
   cd worktrees/validation/<cycleId>
   npm run test && npm run typecheck
   → calcula diff_score

4a. Se diff_score > 0.92 e tests_passed:
    git worktree add worktrees/integration/<cycleId> main
    → cherry-pick ou merge generation → integration
    → commit inteligente com AI-META
    → fast-forward main
    → git worktree remove (todos os worktrees do ciclo)
    → git branch -d (branches efêmeros)

4b. Se diff_score ≤ 0.92:
    → feedback para OpenAI (o que falhou + score parcial)
    → OpenAI regenera em novo generation/<cycleId>/retry-N
    → volta ao passo 3
    → máximo 3 retries antes de escalar para Claude replanjar
```

---

## Redis — Estado dos Worktrees Ativos

```
ace:worktree:<cycleId>:status    → "planning" | "generating" | "validating" | "integrating" | "done" | "failed"
ace:worktree:<cycleId>:score     → diff_score parcial (float)
ace:worktree:<cycleId>:path      → path absoluto do worktree ativo
ace:worktree:<cycleId>:retries   → contador de retries
ace:worktree:active              → SET de cycleIds ativos
```

TTL: 24h (limpeza automática de worktrees órfãos).

---

## Commit Inteligente com AI-META

Todo merge para `main` gera um commit com provenance completo:

```
feat(ki): implementar knowledge_store.ts — KI Priority Absolute

Busca semântica via Qdrant. Top-3 KIs injetados no system prompt.
Filesystem .dyad/knowledge/ para artefatos. enableKnowledgeItems flag.

[AI-META]
orchestrator:     claude-sonnet-4-6
generation:       gpt-4o
validation:       codex-cli
diff_score:       0.94
worktree_cycle:   1743523200-42-req-7f3a
retries:          1
doc_sync:         true
spec_ref:         docs/adrs/ADR-003-knowledge-items.md
tests_passed:     206/206 + 12 novos
qdrant_kis_used:  3
```

---

## Blast Radius Sandbox

Nenhuma mudança chega ao `main` sem passar pelo worktree de validação. Se o Codex encontra erro:

```
validation/<cycleId>: npm run test → FAIL (8 testes)
→ worktree descartado (git worktree remove)
→ branch efêmero deletado (git branch -d)
→ main permanece inalterado
→ feedback estruturado para OpenAI
```

O `main` é **sempre deployável**. Isso elimina estados intermediários quebrados.

---

## Integração com TrajectoryRecorder (ADR-001)

Cada `TrajectoryStep` registra o worktree em que foi executado:

```typescript
export interface TrajectoryStep {
  id: string;
  toolName: string;
  status: "pending" | "running" | "success" | "error";
  startedAt: number;
  durationMs?: number;
  worktreePath?: string;   // ← ADICIONADO: path do worktree ativo
  worktreeRole?: "planning" | "generation" | "validation" | "integration";
  cycleId?: string;
}
```

O DAG (ADR-004) visualiza worktrees como subgrafos paralelos com bordas coloridas por papel.

---

## Implementação — WorktreeManager

```typescript
// src/pro/main/ipc/handlers/local_agent/worktree_manager.ts

export class WorktreeManager {
  constructor(private repoPath: string, private redis: RedisClient) {}

  async create(cycleId: string, role: WorktreeRole): Promise<string>
  // git worktree add worktrees/<role>/<cycleId> -b cycle/<cycleId>/<role>
  // redis SET ace:worktree:<cycleId>:path
  // retorna path absoluto

  async remove(cycleId: string, role: WorktreeRole): Promise<void>
  // git worktree remove worktrees/<role>/<cycleId>
  // git branch -d cycle/<cycleId>/<role>
  // redis DEL ace:worktree:<cycleId>:*

  async getStatus(cycleId: string): Promise<WorktreeStatus>
  // redis GET ace:worktree:<cycleId>:status

  async listActive(): Promise<string[]>
  // redis SMEMBERS ace:worktree:active

  async cleanup(olderThanMs = 86400000): Promise<void>
  // remove worktrees órfãos (TTL > 24h)
}
```

---

## Arquivos Afetados

| Arquivo | Ação |
|---------|------|
| `src/pro/main/ipc/handlers/local_agent/worktree_manager.ts` | Criar |
| `src/pro/main/ipc/handlers/local_agent/trajectory_recorder.ts` | Modificar (+ worktreePath, cycleId) |
| `src/pro/main/ipc/handlers/local_agent/local_agent_handler.ts` | Modificar (instanciar WorktreeManager por ciclo) |
| `src/atoms/trajectoryAtoms.ts` | Modificar (+ worktreeRole no TrajectoryStep) |
| `src/components/chat/TrajectoryDagView.tsx` | Modificar (subgrafos por worktree) |

---

## Critérios de Aceitação

- [ ] Worktree criado automaticamente no início de cada ciclo de geração
- [ ] `npm run test` em worktree de validação antes de qualquer merge
- [ ] Falha no validation worktree → main inalterado
- [ ] Commit com `[AI-META]` completo após merge bem-sucedido
- [ ] Redis rastreia estado de todos os worktrees ativos
- [ ] Cleanup automático de worktrees órfãos (> 24h)

---

## Referências

- [ADR-001](ADR-001-brain-state-machine.md) — TrajectoryRecorder (worktreePath)
- [ADR-004](ADR-004-dag-trajectory-visualization.md) — DAG com subgrafos de worktree
- [ADR-006](ADR-006-multimodel-orchestration.md) — papéis Claude/OpenAI/Codex por worktree

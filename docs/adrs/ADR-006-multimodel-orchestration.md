# ADR-006: Multi-Model Orchestration — Claude + OpenAI + Codex com OODA Loop

**Status:** Accepted  
**Date:** 2026-04-01  
**Sprint:** Core (pré-requisito para todos os sprints)

---

## Contexto

O OneBrain precisa de uma arquitetura cognitiva explícita para orquestrar múltiplos modelos em papéis distintos. A simples adição de "mais modelos" sem contratos claros gera:

- Redundância sem ganho (dois modelos fazendo a mesma coisa)
- Conflito sem resolução (dois modelos divergem, nenhum mecanismo decide)
- Custo explosivo (sem critério de parada, loops infinitos)

A solução é explorar as **diferenças cognitivas reais** entre Claude e GPT-4o, atribuir papéis que maximizam essas diferenças, e usar Codex CLI como validador determinístico (não probabilístico).

---

## Diferenças Cognitivas — Base da Divisão de Papéis

| Dimensão | Claude Sonnet 4.6 | GPT-4o |
|----------|-------------------|--------|
| Raciocínio arquitetural | Superior — nuançado, considera trade-offs | Bom — mais assertivo, menos nuançado |
| Estruturação de output | Excelente em prose técnica | Excelente em JSON/YAML estruturado |
| Finding / extração | Conservador em incerteza | Mais agressivo em síntese |
| Contexto longo | 200K tokens, alta fidelidade | 128K tokens, degradação gradual |
| Custo por token | Maior | Menor |
| Velocidade | Mais lento em raciocínio | Mais rápido em geração |

**Conclusão arquitetural:** Claude planeja e arbitra. GPT-4o encontra e gera. Codex executa e valida.

---

## Decisão

Implementar OODA Loop com três agentes especializados em papéis não-sobreponíveis. Claude é o único com autoridade de merge. GPT-4o nunca escreve diretamente em `main`. Codex nunca planeja — apenas executa e reporta.

---

## Arquitetura OODA Multi-Modelo

```
┌─────────────────────────────────────────────────────────────────┐
│                         OODA LOOP                               │
│                                                                 │
│  OBSERVE ──────────────────────────────────────────────────┐   │
│    Redis: estado atual do sistema                          │   │
│    Qdrant: contexto semântico (KIs + gerações anteriores)  │   │
│    Git: histórico de commits + diff_scores anteriores      │   │
│                                                            ▼   │
│  ORIENT ───────────────────────────────────────────────────┐   │
│    Claude analisa gaps (spec vs implementação atual)       │   │
│    Qdrant: "qual geração anterior é similar a esta task?"  │   │
│    Redis: diff_scores de ciclos anteriores para calibrar   │   │
│                                                            ▼   │
│  DECIDE ───────────────────────────────────────────────────┐   │
│    Claude: Task Graph + Spec YAML + ADR reference          │   │
│    Output: prompt estruturado para GPT-4o                  │   │
│    worktree/planning/<cycleId> criado                      │   │
│                                                            ▼   │
│  ACT ──────────────────────────────────────────────────────┐   │
│    GPT-4o: Finding (Qdrant) + Generation (worktree)        │   │
│    Codex CLI: Execução + Validação (worktree/validation)   │   │
│    Diff Score calculado                                    │   │
│    Claude: Árbitro final (merge ou retry)                  │   │
│                                                            ▼   │
│  ←──────────────── feedback loop (max 3 retries) ──────────┘   │
└─────────────────────────────────────────────────────────────────┘
```

---

## Papéis Formais

### Claude Sonnet 4.6 — Orquestrador + Árbitro

**Responsabilidades:**
- Lê estado completo do sistema (Observe + Orient)
- Gera Task Graph e Spec YAML (Decide)
- Arbitra divergências entre GPT-4o e Codex
- Única autoridade para aprovar merge em `main`
- Escreve ADRs e documentação arquitetural
- Ajusta prompts de GPT-4o após retries

**NÃO faz:**
- Geração de código boilerplate (custo alto por token)
- Finding semântico bruto (GPT-4o + Qdrant é mais rápido)
- Execução de comandos (Codex)

**Modelo:** `claude-sonnet-4-6` (via Claude CLI OAuth ou Anthropic API direta)

---

### GPT-4o — Finding + Generation

**Responsabilidades:**
- Finding: busca Qdrant por contexto semântico relevante
- Geração de código TypeScript + Go conforme spec de Claude
- Geração de documentação estruturada (YAML, JSON, Markdown)
- Geração dos 3 comentários inteligentes `[INTENT/LOGIC/SPEC]`
- Geração de embeddings via `text-embedding-3-small` para novos KIs

**NÃO faz:**
- Decisões arquiteturais (Claude árbitro)
- Merge em `main` (passa por Codex + Claude)
- Leitura de state global (recebe contexto via prompt de Claude)

**Modelo:** `gpt-4o` para geração, `gpt-4o-mini` para finding rápido

---

### Codex CLI — Executor + Validador

**Responsabilidades:**
- Executa código gerado por GPT-4o no worktree de validação
- Roda `npm run test`, `npm run typecheck`, `npm run lint`
- Calcula `diff_score` (veja seção abaixo)
- Analisa divergências doc ↔ código via `[SPEC]` refs
- Reporta resultado estruturado para Claude árbitro

**NÃO faz:**
- Planejamento (Claude)
- Geração criativa (GPT-4o)
- Decisão de merge (Claude)

---

## Diff Score Engine

```typescript
interface DiffScoreResult {
  semantic: number;        // similaridade semântica spec vs implementação (Qdrant)
  structural: number;      // AST consistency — funções/exports esperados presentes
  tests: number;           // taxa de testes passando (passed / total)
  docSync: number;         // [SPEC] refs válidas no código vs spec desatualizada
  overall: number;         // média ponderada
}

// Pesos
const WEIGHTS = {
  semantic:   0.30,
  structural: 0.25,
  tests:      0.30,
  docSync:    0.15,
};

// Threshold de merge
const MERGE_THRESHOLD = 0.92;
const RETRY_THRESHOLD = 0.70;  // abaixo disso → Claude replanja (não só regenera)
```

**Cálculo:**
- `semantic`: embedding do código gerado vs embedding da spec (Qdrant cosine)
- `structural`: verifica se exports esperados pela spec existem (AST parse)
- `tests`: `passed / (passed + failed)` do `npm run test`
- `docSync`: conta `[SPEC]` refs válidas / total refs no arquivo gerado

---

## Sistema de 3 Comentários Inteligentes

GPT-4o gera comentários sincronizados com a spec para cada bloco lógico:

```typescript
// [INTENT]  Busca os 3 KIs mais relevantes para o prompt do usuário
// [LOGIC]   fuse.js fuzzy match em summaries.json → carrega content.md dos top-3
// [SPEC]    docs/adrs/ADR-003-knowledge-items.md#search | score:0.94 | cycle:1743523200-42
async function searchKnowledgeItems(appPath: string, query: string): Promise<KiResult[]>
```

**`[SPEC]` ref format:**
```
[SPEC] <adr-path>#<section> | score:<diff_score> | cycle:<cycleId>
```

Quando spec muda → `[SPEC]` refs ficam stale → `docSync` score cai → próximo ciclo detecta drift.

---

## Critério de Parada

```
diff_score > 0.92 AND tests_passed: → MERGE (sucesso)
diff_score 0.70-0.92 AND retries < 3: → RETRY GPT-4o com feedback
diff_score < 0.70 OR retries >= 3: → REPLAN (Claude replanja do zero)
retries >= 5: → ESCALATE (notifica usuário, aguarda intervenção)
```

Sem critério de parada → loops infinitos + custo explosivo. Esse contrato é obrigatório.

---

## Output Final por Ciclo

```
/docs/
  adrs/ADR-XXX-<feature>.md      ← Claude escreveu
  UPGRADE-ANALYSIS.md            ← Claude atualiza

/src/
  <feature>.ts                   ← GPT-4o gerou, Codex validou
  <feature>.test.ts              ← GPT-4o gerou, Codex confirmou

/meta/
  mapping.json                   ← grafo de dependências (gerado por Codex)
  cycles/<cycleId>/
    spec.yaml                    ← spec original de Claude
    diff_score.json              ← breakdown do score por dimensão
    ai_meta.json                 ← provenance completo do ciclo
```

**mapping.json:**
```json
{
  "searchKnowledgeItems": {
    "spec_ref": "docs/adrs/ADR-003-knowledge-items.md#search",
    "dependencies": ["summaries.json", "fuse.js", "fs/promises"],
    "generated_by": "gpt-4o",
    "validated_by": "codex-cli",
    "diff_score": 0.94,
    "cycle": "1743523200-42-req-7f3a"
  }
}
```

---

## Arquivos Afetados

| Arquivo | Ação |
|---------|------|
| `src/pro/main/ipc/handlers/local_agent/ooda_engine.ts` | Criar — orquestra o loop completo |
| `src/pro/main/ipc/handlers/local_agent/diff_score_engine.ts` | Criar — calcula score multidimensional |
| `src/pro/main/ipc/handlers/local_agent/model_router.ts` | Criar — roteia tasks por papel |
| `src/ipc/handlers/meta_handlers.ts` | Criar — serve mapping.json + cycles/ via IPC |

---

## Critérios de Aceitação

- [ ] Claude gera spec antes de qualquer geração GPT-4o
- [ ] GPT-4o nunca escreve em `main` diretamente
- [ ] diff_score calculado antes de todo merge
- [ ] Merge rejeitado automaticamente se score < 0.92
- [ ] `[AI-META]` presente em todo commit gerado pelo sistema
- [ ] `mapping.json` atualizado após cada ciclo bem-sucedido
- [ ] Critério de parada evita loops infinitos (max 5 retries com escalation)

---

## Referências

- [ADR-005](ADR-005-git-worktree-pipeline.md) — isolamento por worktree
- [ADR-001](ADR-001-brain-state-machine.md) — Brain State Machine
- [ADR-003](ADR-003-knowledge-items.md) — Qdrant para finding semântico
- Antigravity docs: `03-brain.md`, `34-brain-execution-intelligence.md`, `05-agent-chat-models.md`

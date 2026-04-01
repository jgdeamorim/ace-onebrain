# ADR-004: DAG/Trajectory Visualization — dagre-d3-es + Side Panel

**Status:** Accepted  
**Date:** 2026-04-01  
**Sprint:** 3 (depende de ADR-001)

---

## Contexto

O `TrajectoryRecorder` (ADR-001) persiste o histórico estruturado de execução em `.dyad/trajectories/`. Esse dado é valioso mas inacessível — não há forma de visualizar o que o agente executou, em que ordem, com qual resultado, em qual tempo.

Para execuções complexas (10+ tool calls, múltiplos arquivos modificados, erros intermediários), a ausência de visualização torna diagnóstico e auditoria impossíveis.

O Antigravity resolve com renderização da Trajectory como grafo DAG via dagre-d3-es.

---

## Decisão

Implementar `TrajectoryPanel` como side panel opcional (não modal), acessível via botão no `ChatHeader`, que renderiza a Trajectory do chat ativo como grafo DAG via dagre-d3-es.

---

## Alternativas Consideradas

### A) Lista linear de steps (sem grafo)
- **Prós:** Zero nova dependência. Simples.
- **Contras:** Não comunica paralelismo ou dependências. DAG tem valor arquitetural educativo.

### B) React Flow
- **Prós:** Ecosistema rico, pan/zoom nativo, handles de conexão
- **Contras:** +400KB bundle. Overhead significativo para visualização de leitura (sem edição).

### C) vis.js / sigma.js
- **Prós:** Renderização de grafo robusta
- **Contras:** Bundle size comparável ao React Flow. APIs mais complexas.

### D) dagre-d3-es ✅ (escolhida)
- **Prós:** ~120KB bundle. API simples para grafos directed acyclic. dagre para layout automático, d3-selection para renderização SVG. Mesmo stack do Antigravity.
- **Contras:** SVG em vez de Canvas (limitação de performance para > 500 nós). Aceitável para trajetórias de agente (tipicamente < 50 nós).

---

## Implementação

### Dependência

```json
// package.json
"dagre-d3-es": "^7.0.10"
```

### Estrutura de dados

```typescript
// src/atoms/trajectoryAtoms.ts

export interface TrajectoryData {
  chatId: number;
  requestId: string;
  steps: TrajectoryStep[];
  startedAt: number;
  completedAt?: number;
}

export const trajectoriesByChatIdAtom = atom<Map<number, TrajectoryData[]>>(new Map());
export const activeTrajectoryAtom = atom<TrajectoryData | null>(null);
```

### TrajectoryDagView

```tsx
// src/components/chat/TrajectoryDagView.tsx

// Converte TrajectoryStep[] → dagre.graphlib.Graph
// Nós: círculos coloridos por status
//   pending  → cinza  (#6B7280)
//   running  → azul   (#3B82F6)
//   success  → verde  (#22C55E)
//   error    → vermelho (#EF4444)
// Arestas: setas entre steps sequenciais
// Labels: toolName + durationMs
// Viewport: pan/zoom via d3-zoom

// Tamanho máximo renderizado: 500 nós (paginação por request se exceder)
```

### TrajectoryPanel

```tsx
// src/components/chat/TrajectoryPanel.tsx

// Side panel deslizante (width: 400px, resizable)
// Header: "Execuções — Chat #42" + botão fechar
// Lista de execuções (requestId + timestamp + stepCount)
// Click em execução → abre TrajectoryDagView
// Empty state: "Nenhuma execução registrada para este chat"
```

### IPC Handler

```typescript
// src/ipc/handlers/trajectory_handlers.ts

// listTrajectories(chatId): TrajectoryData[]
// → lê .dyad/trajectories/<chatId>-*.trajectory.json
// → retorna array ordenado por startedAt desc

// getTrajectory(chatId, requestId): TrajectoryData
// → lê arquivo específico
```

### ChatHeader Button

```tsx
// src/components/chat/ChatHeader.tsx — adicionar botão

<Button
  variant="ghost"
  size="icon"
  onClick={() => setTrajectoryPanelOpen(true)}
  title="Ver histórico de execuções"
>
  <NetworkIcon className="h-4 w-4" />
</Button>
```

---

## Arquivos Afetados

| Arquivo | Ação |
|---------|------|
| `package.json` | Modificar (+ dagre-d3-es) |
| `src/atoms/trajectoryAtoms.ts` | Criar |
| `src/components/chat/TrajectoryDagView.tsx` | Criar |
| `src/components/chat/TrajectoryPanel.tsx` | Criar |
| `src/ipc/handlers/trajectory_handlers.ts` | Criar |
| `src/components/chat/ChatHeader.tsx` | Modificar (+botão) |

---

## Dependência de ADR-001

Este ADR depende de `TrajectoryRecorder` (ADR-001) estar implementado e populando `.dyad/trajectories/`. Sem dados, o panel exibe empty state.

**Não implementar este ADR antes do ADR-001 estar estável e testado.**

---

## Limitações da v1

| Limitação | Impacto | Upgrade v2 |
|-----------|---------|------------|
| Sem time scrubber/replay | Não dá para "voltar" no tempo | Snapshot por step em v2 |
| Sem edição no grafo | Só visualização | N/A (read-only intencional) |
| SVG sem Canvas | Performance limitada > 500 nós | Paginação por request |
| Sem diff de artifacts | Não mostra o que mudou por step | Integrar com git diff por step |

---

## Critérios de Aceitação

- [ ] `npm run test` — 206 testes existentes passam
- [ ] `npm run typecheck` — sem erros (dagre-d3-es tem types)
- [ ] `npm run build` — bundle Electron sem erros com dagre-d3-es
- [ ] Após execução com 5+ tool calls → TrajectoryPanel mostra grafo renderizado
- [ ] Nós coloridos corretamente por status
- [ ] Click em execução diferente → grafo atualiza
- [ ] Panel fechar/abrir sem crash

---

## Atualização — 2026-04-01 (Worktrees como subgrafos)

Com o pipeline multi-modelo (ADR-006) e worktrees (ADR-005), o DAG ganha uma nova dimensão visual:

**Subgrafos por worktree:**
```
Ciclo 1743523200-42:
  [planning]──────►[generation]──────►[validation]──────►[main]
      │                  │                  │
   Claude spec       GPT-4o code        Codex test
   (azul escuro)    (azul claro)        (laranja)
                                        score: 0.94 ✓
```

Nós coloridos por papel:
- `planning` → roxo (Claude)
- `generation` → azul (GPT-4o)  
- `validation` → laranja (Codex)
- `integration/main` → verde (merge aprovado)
- `failed` → vermelho (descartado)

Bordas entre worktrees indicam handoff de dados (spec → prompt → código → resultado).

## Referências

- Antigravity docs: `02-dag.md`, `29-teiagravity-observability.md`
- dagre-d3-es: https://github.com/niclas-g/dagre-d3-es
- OneBrain: `src/components/chat/ChatHeader.tsx`, ADR-001 (TrajectoryRecorder)
- [ADR-005](ADR-005-git-worktree-pipeline.md) — worktrees como subgrafos
- [ADR-006](ADR-006-multimodel-orchestration.md) — papéis por modelo = cores no DAG

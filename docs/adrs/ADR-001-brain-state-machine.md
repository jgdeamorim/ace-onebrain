# ADR-001: Brain State Machine — Planning Loop com Trajectory Recording

**Status:** Accepted  
**Date:** 2026-04-01  
**Sprint:** 1 (crítico)

---

## Contexto

O OneBrain (Dyad v0.41.0) orquestra tool calls via `streamText()` do AI SDK com callbacks `onStepFinish` e `onFinish`. O estado interno do agente é inferido por flags booleanas espalhadas no closure principal:

```typescript
// local_agent_handler.ts — estado atual fragmentado
let compactedMidTurn = false;
let hasInjectedPlanningQuestionnaireReflection = false;
let compactBeforeNextStep = false;
let postMidTurnCompactionStartStep = 0;
```

Problemas resultantes:
1. **Opacidade:** Usuário não sabe o que o agente está fazendo entre tool calls — UI mostra apenas spinner genérico (`StreamingLoadingAnimation`)
2. **Não testável:** Estado distribuído em flags não é unit-testável isoladamente
3. **Sem histórico:** Execuções complexas (10+ tool calls) deixam zero rastro estruturado
4. **Sem debugging:** Quando o agente "trava", não há como saber em qual "fase" ele está

O Antigravity IDE resolve isso com uma state machine de 6 estados explícitos e `Trajectory` persistida por execução.

---

## Decisão

Implementar `BrainStateMachine` como classe TypeScript simples (sem XState) com 6 estados, acoplada a `TrajectoryRecorder` que persiste steps em filesystem.

---

## Alternativas Consideradas

### A) Sem state machine — manter flags booleanas
- **Prós:** Zero esforço
- **Contras:** Problema de opacidade não resolvido. Não escala para sprints 2-3.

### B) XState v5
- **Prós:** State machine formalizada, devtools
- **Contras:** +150KB no bundle Electron. Overhead de abstração para 6 estados simples. Curva de aprendizado.

### C) Classe TypeScript simples com Map de transições ✅ (escolhida)
- **Prós:** Zero dependência nova. Testável com vitest simples. Fácil de entender. Extensível.
- **Contras:** Sem devtools visuais nativos (mitigado pelo BrainStateIndicator).

---

## Implementação

### Estados e Transições

```typescript
// src/pro/main/ipc/handlers/local_agent/brain_state_machine.ts

export type BrainState =
  | "IDLE"
  | "PLANNING"
  | "PLANNER_RESPONSE"
  | "EXECUTION"
  | "CASCADE_STEP_COMPLETED"
  | "DONE";

const TRANSITIONS: Record<BrainState, BrainState[]> = {
  IDLE:                    ["PLANNING"],
  PLANNING:                ["PLANNER_RESPONSE", "EXECUTION"],
  PLANNER_RESPONSE:        ["EXECUTION", "DONE"],
  EXECUTION:               ["CASCADE_STEP_COMPLETED", "DONE"],
  CASCADE_STEP_COMPLETED:  ["EXECUTION", "PLANNING", "DONE"],
  DONE:                    ["IDLE"],
};
```

### Trajectory Recording

```typescript
// src/pro/main/ipc/handlers/local_agent/trajectory_recorder.ts

export interface TrajectoryStep {
  id: string;           // uuid v4
  toolName: string;
  inputHash: string;    // SHA-256 dos inputs (sem dados sensíveis)
  status: "pending" | "running" | "success" | "error";
  startedAt: number;    // Date.now()
  durationMs?: number;
  errorMessage?: string;
}

// Persiste em: .dyad/trajectories/<chatId>-<requestId>.trajectory.json
```

### Hook no onStepFinish (feature-flagged)

```typescript
// local_agent_handler.ts — linha ~783

onStepFinish: async (step) => {
  // Guard: sem impacto se flag desligada
  if (settings.enableBrainTracking !== false) {
    const toolCalls = step.toolCalls ?? [];
    for (const call of toolCalls) {
      brainMachine.transition("CASCADE_STEP_COMPLETED");
      trajectoryRecorder.recordStep({
        toolName: call.toolName,
        status: "success",
        durationMs: /* calculado */,
      });
    }
    safeSend(sender, "brain:state:update", {
      chatId: req.chatId,
      state: brainMachine.current,
      stepCount: trajectoryRecorder.stepCount,
    });
  }
  // ... lógica existente de compaction
}
```

### UI — BrainStateIndicator

```tsx
// src/components/chat/BrainStateIndicator.tsx
// Substitui/complementa StreamingLoadingAnimation no variant "initial"

// Exibe:
// ● PLANNING   step 3/7   write_file   1.2s
//   [████████░░░░░░░░░░░░] 43%
```

### Atom Jotai

```typescript
// src/atoms/brainAtoms.ts
export interface BrainStateData {
  state: BrainState;
  currentTool?: string;
  stepCount: number;
  elapsedMs: number;
}

export const brainStateByChatIdAtom = atom<Map<number, BrainStateData>>(new Map());
```

---

## Arquivos Afetados

| Arquivo | Ação |
|---------|------|
| `src/pro/main/ipc/handlers/local_agent/brain_state_machine.ts` | Criar |
| `src/pro/main/ipc/handlers/local_agent/trajectory_recorder.ts` | Criar |
| `src/atoms/brainAtoms.ts` | Criar |
| `src/components/chat/BrainStateIndicator.tsx` | Criar |
| `src/__tests__/brain_state_machine.test.ts` | Criar |
| `src/pro/main/ipc/handlers/local_agent/local_agent_handler.ts` | Modificar (linha ~783) |
| `src/lib/schemas.ts` | Modificar (adicionar `enableBrainTracking?: boolean`) |
| `src/components/chat/StreamingLoadingAnimation.tsx` | Modificar (integrar BrainStateIndicator) |

---

## Feature Flag

```typescript
// src/lib/schemas.ts — dentro de BaseUserSettingsFields
enableBrainTracking: z.boolean().optional(),
```

Default: `undefined` (funciona como `true`). Desligar: `enableBrainTracking: false`.

---

## Critérios de Aceitação

- [ ] `npm run test` — 206 testes existentes passam
- [ ] `npm run typecheck` — sem erros TypeScript
- [ ] Prompt com 5+ tool calls → `BrainStateIndicator` mostra estado em tempo real na UI
- [ ] `.dyad/trajectories/<chatId>-<requestId>.trajectory.json` criado após execução
- [ ] `brain_state_machine.test.ts` — transições inválidas lançam erro

---

## Atualização — 2026-04-01 (ADR-005 + ADR-006)

Com a adição do pipeline multi-modelo (ADR-006) e worktrees (ADR-005):

**TrajectoryStep** agora inclui metadados de worktree:
```typescript
export interface TrajectoryStep {
  // ... campos existentes
  worktreePath?: string;   // path absoluto do worktree onde o step executou
  worktreeRole?: "planning" | "generation" | "validation" | "integration";
  cycleId?: string;        // liga o step ao ciclo OODA completo
  generatedBy?: "claude" | "gpt-4o" | "codex";
}
```

**Brain State** agora publica via Redis pub/sub (não só `safeSend` IPC):
```typescript
// Redis pub/sub: ace:brain:state:<chatId>
// Renderer subscreve via MCP redis em vez de polling IPC
redis.publish(`ace:brain:state:${chatId}`, JSON.stringify({
  state: brainMachine.current,
  cycleId,
  worktreeRole,
  stepCount: trajectoryRecorder.stepCount,
}));
```

## Referências

- Antigravity docs: `02-dag.md`, `03-brain.md`, `34-brain-execution-intelligence.md`
- OneBrain: `src/pro/main/ipc/handlers/local_agent/local_agent_handler.ts:783`
- [ADR-005](ADR-005-git-worktree-pipeline.md) — worktree lifecycle
- [ADR-006](ADR-006-multimodel-orchestration.md) — papéis por modelo

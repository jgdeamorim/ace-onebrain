# Migration Guide — OneBrain Upgrade para Antigravity Patterns

**Version:** 1.0  
**Date:** 2026-04-01  
**Base:** Dyad v0.41.0 → OneBrain v1.0 (Antigravity-compatible)

---

## Overview

Este guia documenta o processo passo-a-passo de upgrade do OneBrain, preservando compatibilidade com os 206 testes existentes em cada etapa. Cada sprint produz uma versão funcional e deployável — não há estado intermediário quebrado.

**Princípio central:** Feature flags controlam tudo. Cada feature nova pode ser desligada sem impacto no comportamento atual.

---

## Pré-requisitos

```bash
cd "/mnt/dados2/CODE-OSS/ACE-BRAIN PANEL/OneBrain"

# Verificar baseline
npm run test        # deve passar 206 testes
npm run typecheck   # deve retornar 0 erros
npm run lint        # deve retornar 0 warnings

# Verificar deps já presentes
node -e "require('fuse.js'); console.log('fuse.js OK')"
node -e "require('framer-motion'); console.log('framer-motion OK')"
```

---

## Sprint 1 — Brain State Machine + Trajectory Recording

**Branch:** `feat/planning-loop`  
**Duração estimada:** 4-6h de implementação  
**ADR:** [ADR-001](adrs/ADR-001-brain-state-machine.md)

### 1.1 Criar BrainStateMachine

```bash
# Criar arquivo
touch src/pro/main/ipc/handlers/local_agent/brain_state_machine.ts
```

Implementar classe com:
- 6 estados: `IDLE | PLANNING | PLANNER_RESPONSE | EXECUTION | CASCADE_STEP_COMPLETED | DONE`
- Map de transições válidas
- Método `transition(next)` que lança `Error` em transição inválida
- Método `reset()` para reutilização entre requests

### 1.2 Criar TrajectoryRecorder

```bash
touch src/pro/main/ipc/handlers/local_agent/trajectory_recorder.ts
```

Implementar:
- Método `startRequest(chatId, requestId)` — inicializa trajectory
- Método `recordStep(step: TrajectoryStep)` — append atômico
- Método `finalize()` — grava `.dyad/trajectories/<chatId>-<requestId>.trajectory.json`
- Escrita atômica: `writeFile(tmpPath)` → `rename(tmpPath, finalPath)`

### 1.3 Adicionar feature flag em schemas.ts

```typescript
// src/lib/schemas.ts — dentro de BaseUserSettingsFields (linha ~354)
enableBrainTracking: z.boolean().optional(),
```

### 1.4 Criar BrainStateIndicator

```bash
touch src/components/chat/BrainStateIndicator.tsx
```

Props: `{ chatId: number }` — lê de `brainStateByChatIdAtom`.

Display:
```
● EXECUTION   step 4/7   write_file   890ms
```

### 1.5 Criar brainAtoms.ts

```bash
touch src/atoms/brainAtoms.ts
```

### 1.6 Hook em local_agent_handler.ts

Localizar linha ~783 (`onStepFinish`). Adicionar **antes** da lógica existente de compaction:

```typescript
// ADICIONAR: hook brain state machine
if (settings.enableBrainTracking !== false) {
  try {
    const toolCalls = step.toolCalls ?? [];
    for (const call of toolCalls) {
      const stepRecord = trajectoryRecorder.recordStep({ ... });
      brainMachine.transition("CASCADE_STEP_COMPLETED");
    }
    safeSend(sender, "brain:state:update", { ... });
  } catch { /* NoOp — nunca quebrar o loop por tracking */ }
}
// FIM do hook — lógica existente continua abaixo
```

### 1.7 Criar testes

```bash
touch src/__tests__/brain_state_machine.test.ts
```

Cobrir:
- Transições válidas (IDLE→PLANNING, PLANNING→EXECUTION, etc.)
- Transições inválidas lançam `Error`
- `reset()` volta para IDLE

### 1.8 Validação Sprint 1

```bash
npm run test        # 206+ testes passam (+ novos testes do brain_state_machine)
npm run typecheck
npm run lint

# Smoke test manual:
# 1. Abrir app, selecionar projeto com vários arquivos
# 2. Prompt: "Refatora todos os componentes para usar React.memo"
# 3. Verificar BrainStateIndicator atualiza em tempo real
# 4. Verificar arquivo em .dyad/trajectories/ criado após conclusão
```

---

## Sprint 2 — Skills System + Knowledge Items

**Branch:** `feat/skills-knowledge`  
**Duração estimada:** 8-10h  
**ADRs:** [ADR-002](adrs/ADR-002-skills-system.md), [ADR-003](adrs/ADR-003-knowledge-items.md)

### 2.1 Skills System

```bash
touch src/ipc/utils/skills_loader.ts
touch src/pro/main/ipc/handlers/local_agent/tools/load_skill.ts
touch src/components/chat/DyadSkillLoaded.tsx
touch src/__tests__/skills_loader.test.ts
```

**Ordem de implementação:**
1. `skills_loader.ts` (sem UI) → testar com vitest
2. `load_skill.ts` tool → adicionar em `tool_definitions.ts`
3. Modificar `local_agent_prompt.ts` → `buildSkillsBlock()`
4. Modificar `local_agent_handler.ts` → carregar static skills antes do loop
5. `DyadSkillLoaded.tsx` + `DyadMarkdownParser.tsx`

**Criar skill de exemplo para testar:**
```bash
# No app de teste:
mkdir -p .agents/skills/code-style
cat > .agents/skills/code-style/SKILL.md << 'EOF'
---
name: code-style
description: TypeScript code style, naming conventions, and formatting rules for this project.
type: static
priority: 9
triggers: [.ts, .tsx]
---
# Code Style

- Use `const` over `let` when variable is not reassigned
- Prefer arrow functions for callbacks
- Component names: PascalCase
- Utility functions: camelCase
- Files: kebab-case.ts
EOF
```

### 2.2 Knowledge Items

```bash
touch src/ipc/utils/knowledge_store.ts
touch src/pro/main/ipc/handlers/local_agent/tools/create_knowledge_item.ts
touch src/pro/main/ipc/handlers/local_agent/tools/search_knowledge.ts
touch src/components/chat/DyadKnowledgeItem.tsx
touch src/ipc/handlers/knowledge_handlers.ts
touch src/__tests__/knowledge_store.test.ts
```

**Ordem de implementação:**
1. `knowledge_store.ts` (CRUD filesystem) → testar com vitest
2. Tools `create_knowledge_item` + `search_knowledge` → registrar em `tool_definitions.ts`
3. Modificar `local_agent_prompt.ts` → `buildKnowledgeContextBlock()`
4. Modificar `local_agent_handler.ts` → injetar top-3 KIs antes do loop
5. `DyadKnowledgeItem.tsx` + `DyadMarkdownParser.tsx`

### 2.3 Adicionar feature flags

```typescript
// src/lib/schemas.ts
enableSkills: z.boolean().optional(),
enableKnowledgeItems: z.boolean().optional(),
```

### 2.4 Validação Sprint 2

```bash
npm run test        # todos os testes passam
npm run typecheck
npm run lint

# Smoke test Skills:
# 1. Criar .agents/skills/code-style/SKILL.md (ver acima)
# 2. Abrir app, enviar qualquer prompt de código
# 3. Verificar no log: "Static skill loaded: code-style"
# 4. Verificar tag <dyad-skill-loaded name="code-style"> na UI

# Smoke test Knowledge Items:
# 1. Prompt: "Lembre que este projeto usa Zod para validação de schemas"
# 2. Agente chama create_knowledge_item → tag dyad-ki-created na UI
# 3. Nova conversa (mesmo app): verificar no log que KI aparece no system prompt
# 4. Prompt: "Qual biblioteca de validação devo usar?" → agente menciona Zod
```

---

## Sprint 3 — DAG Visualization

**Branch:** `feat/dag-visualization`  
**Duração estimada:** 6-8h  
**ADR:** [ADR-004](adrs/ADR-004-dag-trajectory-visualization.md)  
**Depende de:** Sprint 1 (TrajectoryRecorder)

### 3.1 Instalar dagre-d3-es

```bash
npm install dagre-d3-es@^7.0.10

# Verificar que o build Electron não quebra:
npm run build
```

### 3.2 Criar componentes

```bash
touch src/atoms/trajectoryAtoms.ts
touch src/components/chat/TrajectoryDagView.tsx
touch src/components/chat/TrajectoryPanel.tsx
touch src/ipc/handlers/trajectory_handlers.ts
```

### 3.3 Modificar ChatHeader

Adicionar botão que abre `TrajectoryPanel`:

```tsx
// src/components/chat/ChatHeader.tsx
// Encontrar área de botões de ação (perto de VersionPane)
// Adicionar botão com NetworkIcon do lucide-react (já presente)
```

### 3.4 Validação Sprint 3

```bash
npm run test
npm run typecheck
npm run build   # verificar que dagre-d3-es bundlou corretamente

# Smoke test:
# 1. Executar prompt complexo (5+ tool calls)
# 2. Clicar no botão de TrajectoryPanel no ChatHeader
# 3. Verificar grafo DAG renderizado com nós coloridos
# 4. Verificar que click em outra execução muda o grafo
```

---

## Gerenciamento de Branches e Commits

### Convenção de commits

```
feat(brain): implementar BrainStateMachine com 6 estados
feat(brain): adicionar TrajectoryRecorder — filesystem .dyad/trajectories/
feat(skills): implementar skills_loader.ts com fuse.js matching
feat(skills): adicionar tool load_skill + registro em tool_definitions
feat(ki): implementar knowledge_store.ts — CRUD filesystem
feat(ki): injetar top-3 KIs no system prompt antes do loop
feat(dag): adicionar dagre-d3-es + TrajectoryDagView
chore: adicionar feature flags enableBrainTracking/enableSkills/enableKnowledgeItems
test: brain_state_machine — transições e reset
test: skills_loader — scan, match e static filter
test: knowledge_store — CRUD e search
```

### Workflow de PR

```
main ← feat/planning-loop (Sprint 1)
main ← feat/skills-knowledge (Sprint 2)
main ← feat/dag-visualization (Sprint 3, após Sprint 1 mergeado)
```

Cada PR deve:
1. Passar todos os testes
2. Ter smoke test documentado no PR description
3. Referenciar o ADR correspondente

---

## Rollback

Se qualquer sprint introduzir regressão:

```bash
# Desligar feature via settings (sem rebuild):
# settings.json do app: { "enableBrainTracking": false, "enableSkills": false }

# Rollback de código:
git revert <commit-hash>
git push ace-onebrain main
```

As feature flags garantem que uma feature com bug pode ser desligada sem rollback de código.

---

## Referências

- [ADR-001 — Brain State Machine](adrs/ADR-001-brain-state-machine.md)
- [ADR-002 — Skills System](adrs/ADR-002-skills-system.md)
- [ADR-003 — Knowledge Items](adrs/ADR-003-knowledge-items.md)
- [ADR-004 — DAG Visualization](adrs/ADR-004-dag-trajectory-visualization.md)
- [UPGRADE-ANALYSIS.md](UPGRADE-ANALYSIS.md) — gap analysis completo

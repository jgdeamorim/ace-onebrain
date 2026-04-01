# OneBrain Upgrade Report — Antigravity Patterns Integration

**Version:** 1.0.0  
**Base:** Dyad v0.41.0 (Electron + React 19 + AI SDK + SQLite/Drizzle)  
**Corpus:** 52 docs `docs-antigravity/mapping/` — reverse-engineered from Antigravity IDE (Google)  
**Date:** 2026-04-01  
**Status:** In Progress

---

## 1. Executive Summary

OneBrain é um fork do Dyad v0.41.0 — um builder de apps com IA local-first via Electron. O Antigravity IDE (Google) é um IDE profissional com arquitetura de agente madura, mapeada em 52 documentos técnicos de engenharia reversa.

Este relatório consolida os **4 padrões de maior impacto** identificados no corpus Antigravity e define o roadmap de upgrade do OneBrain com foco em **ROI máximo por esforço mínimo** — sem dependências novas desnecessárias, sem quebrar os 206 testes existentes.

### ROI por Feature

| Feature | ROI | Complexidade | Dependência nova |
|---------|-----|--------------|------------------|
| Planning Loop (Brain State Machine) | **Alto** — visibilidade completa do agente | Média | Nenhuma |
| Skills System | **Alto** — reutilização de contexto entre sessões | Média | Nenhuma (fuse.js já existe) |
| Knowledge Items | **Muito alto** — memória cross-session real | Média-Alta | Nenhuma (filesystem) |
| DAG Visualization | **Médio** — auditoria visual de execuções | Alta | `dagre-d3-es` |

---

## 2. Gap Analysis

### 2.1 Planning Loop — Estado Atual vs Antigravity

**OneBrain atual:**
- `streamText()` com `onStepFinish` e `onFinish` callbacks (lines ~783, ~828 em `local_agent_handler.ts`)
- Nenhuma state machine explícita — estados inferidos por flags booleanas espalhadas (`compactedMidTurn`, `hasInjectedPlanningQuestionnaireReflection`, `compactBeforeNextStep`)
- UI: `StreamingLoadingAnimation.tsx` — spinner genérico sem informação de step atual
- Zero visibilidade do que o agente está fazendo entre tool calls

**Antigravity:**
- 6 estados bem definidos: `IDLE → PLANNING → PLANNER_RESPONSE → EXECUTION → CASCADE_STEP_COMPLETED → DONE`
- `Trajectory` — histórico completo de execução com timing e artifacts por step
- UI: progress indicator por estado + tool name em execução + duração por step
- Revertable steps — pode retroceder a qualquer ponto da trajectory

**Gap identificado:** OneBrain não tem state machine de agente nem trajectory recording. O usuário não sabe o que o agente está fazendo entre tool calls.

**Fix — Fase 2:** `BrainStateMachine` (classe simples, sem XState) + `TrajectoryRecorder` (filesystem `.dyad/trajectories/`) + `BrainStateIndicator.tsx`

---

### 2.2 Skills System — Estado Atual vs Antigravity

**OneBrain atual:**
- `replaceSlashSkillReference()` em `local_agent_handler.ts` — substitui `/skill-name` por conteúdo do DB
- Skills armazenadas em SQLite, sem filesystem scan
- Sem semantic intent matching — skills só ativadas por slash command explícito
- Sem manifest XML no system prompt — agente não "sabe" quais skills existem até ser chamado

**Antigravity:**
- Skills em `.agents/skills/<name>/SKILL.md` — filesystem-first, versionável via git
- **3 tipos:** Static (sempre presentes), Contextual/JIT (intent matching), Workflow (receita determinística)
- Manifest injetado no system prompt no início de cada cascade — agente conhece todas as skills disponíveis
- `view_file` do SKILL.md completo só quando relevante — economia de tokens
- `STATIC_CREDIT` — skills estáticas têm custo de tokens declarado e gerenciado

**Gap identificado:** Skills no OneBrain são opacas ao agente (não aparecem no system prompt) e ativadas apenas por comando explícito. Sem JIT loading contextual.

**Fix — Fase 3:** `skills_loader.ts` (scan `.agents/skills/**/*.md` + fuse.js matching) + `load_skill` tool + manifest XML no system prompt

---

### 2.3 Knowledge Items — Estado Atual vs Antigravity

**OneBrain atual:**
- Compaction existe (`enableContextCompaction`) mas é **token compression** — não é memória semântica
- Cada nova sessão começa do zero — zero persistência de decisões arquiteturais
- Nenhum mecanismo de "lembrar" fora do contexto da conversa atual

**Antigravity:**
- KIs em `~/.gemini/antigravity/knowledge/<uuid>/` — filesystem, cross-session
- **4 tipos por authority:** `workspace`, `user`, `mcp` (session), `system` (global)
- **KI Priority Absolute Rule** — KIs documentados sobrepõem suposições do agente
- Índice rápido em `summaries.json` — RAG sem embedding, busca por fuse.js
- Top-3 KIs relevantes injetados no system prompt antes do loop principal
- `knowledgeItemsWatchManager` — watcher que cria KIs automaticamente de decisões arquiteturais

**Gap identificado:** OneBrain perde todo o contexto arquitetural entre sessões. Decisões tomadas em uma conversa são esquecidas na próxima.

**Fix — Fase 4a:** `knowledge_store.ts` + `create_knowledge_item` tool + `search_knowledge` tool + injeção de top-3 KIs no system prompt

---

### 2.4 DAG Visualization — Estado Atual vs Antigravity

**OneBrain atual:**
- Zero visualização do grafo de execução
- `onStepFinish` registra apenas tokens — sem dados estruturados por step
- Histórico de execução perdido após o fim da conversa

**Antigravity:**
- DAG **implícita** — construída pela sequência de CortexSteps em uma Cascade
- `Trajectory` persiste cada step com: toolName, input, output, durationMs, status
- UI: dagre-d3-es com nós coloridos por status (pending/running/success/error)
- Time scrubber — replay de qualquer ponto da execução passada
- Blast radius preview antes de executar overrides

**Gap identificado:** OneBrain não persiste estrutura de execução e não tem visualização de DAG.

**Fix — Fase 4b:** `TrajectoryDagView.tsx` com `dagre-d3-es` (nova dep, ~120KB) + `TrajectoryPanel.tsx` + side panel no ChatHeader

---

## 3. Roadmap por Fase

### Fase 0 — Relatório Técnico ✅
Documentação completa dos gaps e decisões arquiteturais. (Este arquivo.)

### Fase 1 — GitHub Privado
```bash
gh repo create ace-onebrain --private \
  --description "OneBrain — Dyad fork with Antigravity Brain/Skills/KI patterns"
git remote add ace-onebrain git@github.com:jgdeamorim/ace-onebrain.git
git push ace-onebrain main
```

Branches por fase:
- `feat/planning-loop` — Brain State Machine + Trajectory
- `feat/skills-system` — Skills JIT + manifest
- `feat/knowledge-items` — KI store + RAG
- `feat/dag-visualization` — dagre-d3-es DAG (depende de Fase 2)

### Fase 2 — Planning Loop (Maior impacto)

**5 arquivos novos:**
1. `src/pro/main/ipc/handlers/local_agent/brain_state_machine.ts` — 6 estados, classe simples
2. `src/pro/main/ipc/handlers/local_agent/trajectory_recorder.ts` — filesystem `.dyad/trajectories/`
3. `src/atoms/brainAtoms.ts` — `brainStateByChatIdAtom`
4. `src/components/chat/BrainStateIndicator.tsx` — UI de estado + step + tool
5. `src/__tests__/brain_state_machine.test.ts`

**3 arquivos modificados:**
- `local_agent_handler.ts` — hook no `onStepFinish` (line ~783)
- `src/lib/schemas.ts` — `enableBrainTracking?: boolean`
- `src/components/chat/StreamingLoadingAnimation.tsx` — integrar BrainStateIndicator

**Estimativa:** ~400 linhas de código novo, ~50 linhas modificadas

### Fase 3 — Skills System

**4 arquivos novos:**
1. `src/ipc/utils/skills_loader.ts` — scan + fuse.js matching
2. `src/pro/main/ipc/handlers/local_agent/tools/load_skill.ts` — tool explícita
3. `src/components/chat/DyadSkillLoaded.tsx` — render tag
4. `src/__tests__/skills_loader.test.ts`

**5 arquivos modificados:**
- `src/prompts/local_agent_prompt.ts` — `buildSkillsBlock()` XML no system prompt
- `local_agent_handler.ts` — static skills antes do loop
- `tool_definitions.ts` — registrar `load_skill`
- `src/components/chat/DyadMarkdownParser.tsx` — tag `dyad-skill-loaded`
- `src/ipc/handlers/gitignoreUtils.ts` — adicionar `.agents/`

**Estimativa:** ~300 linhas de código novo, ~80 linhas modificadas

### Fase 4a — Knowledge Item System

**6 arquivos novos:**
1. `src/ipc/utils/knowledge_store.ts` — CRUD + fuse.js search
2. `src/pro/main/ipc/handlers/local_agent/tools/create_knowledge_item.ts`
3. `src/pro/main/ipc/handlers/local_agent/tools/search_knowledge.ts`
4. `src/components/chat/DyadKnowledgeItem.tsx` — tags `dyad-ki-created` / `dyad-ki-retrieved`
5. `src/ipc/handlers/knowledge_handlers.ts` — IPC list/search/delete
6. `src/__tests__/knowledge_store.test.ts`

**4 arquivos modificados:**
- `tool_definitions.ts` — 2 novas tools
- `src/prompts/local_agent_prompt.ts` — `buildKnowledgeContextBlock()`
- `local_agent_handler.ts` — injetar top-3 KIs relevantes
- `DyadMarkdownParser.tsx` — 2 novas tags

**Estimativa:** ~450 linhas de código novo, ~60 linhas modificadas

### Fase 4b — DAG Visualization (Depende da Fase 2)

**4 arquivos novos:**
1. `src/atoms/trajectoryAtoms.ts`
2. `src/components/chat/TrajectoryDagView.tsx` — dagre-d3-es
3. `src/components/chat/TrajectoryPanel.tsx` — side panel
4. `src/ipc/handlers/trajectory_handlers.ts` — ler `.dyad/trajectories/`

**2 arquivos modificados:**
- `package.json` — `"dagre-d3-es": "^7.0.10"`
- `src/components/chat/ChatHeader.tsx` — botão TrajectoryPanel

**Estimativa:** ~350 linhas de código novo, ~30 linhas modificadas

---

## 4. Decisões Arquiteturais

| Decisão | Escolha | Alternativa Rejeitada | Motivo |
|---------|---------|----------------------|--------|
| Skill/KI matching | `fuse.js` v7 (já presente) | Embeddings (OpenAI/local) | Sem infra de embedding para v1; fuse.js já no bundle |
| State machine | Classe simples com Map de transições | XState | XState = +150KB bundle; overkill para 6 estados |
| Persistência trajetórias | Filesystem `.dyad/trajectories/` | Nova tabela SQLite | Sem migration; segue padrão `.dyad/plans/` existente |
| Persistência KIs | Filesystem `.dyad/knowledge/` | Nova tabela SQLite | Mesmo motivo; KIs são artefatos editáveis, não SQL rows |
| Feature flags | `enableBrainTracking`, `enableSkills` | Sem flags | 206 testes existentes devem continuar passando |
| Skills activation | Tool explícita `load_skill` | Injeção automática total | Mais testável; agente decide quando carregar |
| Static skills | Injetadas antes do loop | Só no manifest | Skills de governance devem estar sempre ativas |
| DAG renderer | dagre-d3-es | React Flow, vis.js | dagre-d3-es é mais leve (~120KB vs React Flow ~400KB) |

---

## 5. Riscos e Mitigações

| Risco | Probabilidade | Impacto | Mitigação |
|-------|--------------|---------|-----------|
| `onStepFinish` handler quebra se state machine lançar exceção | Alta | Alto | Try/catch em toda a BrainStateMachine; NoOp se `enableBrainTracking !== true` |
| Skills scan lento em workspaces grandes | Média | Médio | Scan lazy com cache em memória por sessão; glob limitado a `.agents/skills/**/*.md` |
| KI filesystem conflicts em acessos simultâneos | Baixa | Médio | Writes atômicos via temp file + rename; índice `summaries.json` append-only |
| `dagre-d3-es` incompatível com Vite/Electron | Baixa | Alto | Verificar build antes de implementar; fallback para lista de steps se bundle falhar |
| fuse.js match impreciso ativa skill errada | Média | Baixo | Threshold mínimo 0.6; log do match score para debug; tool `load_skill` é sempre opt-in do agente |

---

## 6. Arquivos Críticos (não modificar sem ler antes)

| Arquivo | Razão |
|---------|-------|
| `src/pro/main/ipc/handlers/local_agent/local_agent_handler.ts` | Agent loop principal (~1787 linhas) — modificações erradas quebram todo o sistema |
| `src/prompts/local_agent_prompt.ts` | System prompt builder — tokens têm custo real |
| `src/pro/main/ipc/handlers/local_agent/tool_definitions.ts` | Registry de tools — imports errados crasham o app |
| `src/db/schema.ts` | Schema SQLite — evitar novas migrations |
| `src/components/chat/DyadMarkdownParser.tsx` | Parser de XML tags — regex frágil |

---

## 7. Verificação

```bash
# Após cada fase:
cd "/mnt/dados2/CODE-OSS/ACE-BRAIN PANEL/OneBrain"
npm run test        # 206 testes devem passar
npm run typecheck   # TypeScript strict
npm run lint        # Biome

# E2E Fase 2 — Planning Loop:
# Abrir app → prompt complexo → verificar BrainStateIndicator na UI
# Verificar .dyad/trajectories/<chatId>-<requestId>.trajectory.json gerado

# E2E Fase 3 — Skills:
# Criar .agents/skills/test-skill/SKILL.md no app de teste
# Verificar manifest XML no system prompt (log)
# Verificar tag <dyad-skill-loaded> renderizada na UI

# E2E Fase 4a — Knowledge Items:
# Usar tool create_knowledge_item em conversa
# Verificar .dyad/knowledge/<uuid>/metadata.json + summaries.json
# Nova conversa → top-3 KIs relevantes aparecem no system prompt

# GitHub:
gh repo view jgdeamorim/ace-onebrain
```

---

*Gerado automaticamente com base em 52 docs de engenharia reversa do Antigravity IDE (Google). Corpus completo em `docs-antigravity/mapping/`.*

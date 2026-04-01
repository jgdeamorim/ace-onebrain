# OneBrain — Upgrade Analysis: Antigravity Patterns

**Status:** Draft  
**Base:** Dyad v0.41.0 | Corpus: 52 docs `docs-antigravity/mapping/`  
**Date:** 2026-04-01

---

## 1. Metodologia

Este documento é resultado de análise sistemática de todos os 52 documentos de engenharia reversa do Antigravity IDE (Google). Para cada área, a análise responde:

1. O que Antigravity implementa e como funciona tecnicamente
2. O que o OneBrain (Dyad) tem hoje
3. O gap real (o que falta, o que pode melhorar)
4. Viabilidade de adaptação para arquitetura Electron local-first
5. O que **não** faz sentido trazer (overkill, infra diferente)

---

## 2. Matriz de Gap por Área

| Área | Antigravity | OneBrain atual | Gap | Viabilidade |
|------|-------------|---------------|-----|-------------|
| Planning Loop / Brain State | 6 estados explícitos + Three-Tier Cache | flags booleanas espalhadas | ALTO | ✅ Alta |
| Skills System | JIT + Static + Manual + workspace scan | slash command → SQLite | ALTO | ✅ Alta |
| Knowledge Items / RAG | tree-sitter + embeddings + KI Priority Absolute | compaction token-only | MUITO ALTO | ✅ Média-Alta |
| DAG / Cascade / Trajectory | CortexStep 160+ tipos + Trajectory persistida | zero | ALTO | ✅ Alta |
| Terminal / PTY | node-pty sempre + Z0 enum + allowlist | child_process pipe | MÉDIO | ✅ Alta |
| Diff / Apply | Structured Replacement Chunks | patch apply padrão | BAIXO | ✅ Média |
| Auth / Billing | Google OAuth + STATIC_CREDIT + Vertex routing | local API keys | N/A | ❌ Não trazer |
| Protocol / gRPC | Protobuf + @bufbuild + AG-UI streaming | AI SDK streams | BAIXO | ✅ Já OK |
| UX / Layout | 8-screen onboarding + Agent panel + Tab Jump | funcional mas básico | MÉDIO | ✅ Alta |
| Feature Flags | Unleash + 30+ flags | `enableXxx` booleanas | BAIXO | ✅ Já OK |
| Telemetry | Clearcut + 4 níveis + PII redaction | electron-log básico | BAIXO | Opcional |
| Computer Use | chrome-devtools-mcp + Puppeteer + a11y tree | não existe | MÉDIO | ✅ Média |

---

## 3. Gap Analysis Detalhado

### 3.1 Planning Loop / Brain State Machine

**Antigravity — Como funciona:**

O Brain do Antigravity implementa uma máquina de estados com 6 fases bem definidas:

```
IDLE → PLANNING → PLANNER_RESPONSE → EXECUTION → CASCADE_STEP_COMPLETED → DONE
```

Além dos estados, o sistema usa **Three-Tier Context Cache**:
- **L1 (Hot):** Mensagens conversacionais ativas — sempre preservado
- **L2 (Warm):** Summaries + metadados comprimidos — comprimido sob pressão
- **L3 (Cold):** KIs + histórico on-demand — descartado primeiro, "pague pelo que lê"

Quando o token limit é atingido, L1 é preservado integralmente, L2 comprimido, L3 descartado — mas o "North Star" (objetivo original da sessão) é sempre preservado em L1.

**OneBrain atual:**

Estado do agente é inferido por flags booleanas:
```typescript
let compactedMidTurn = false;
let hasInjectedPlanningQuestionnaireReflection = false;
let compactBeforeNextStep = false;
```

Sem transições explícitas, sem UI de estado, sem histórico de execução estruturado.

**Gap:**
- Zero visibilidade do que o agente está fazendo entre tool calls
- Sem state machine = comportamento difícil de testar e depurar
- Three-Tier Cache não existe — compaction é all-or-nothing

**O que trazer:**
- State machine com 6 estados (classe TypeScript simples, sem XState)
- `BrainStateIndicator` — componente UI que mostra estado atual + tool em execução
- Three-Tier Cache: preservar estrutura de mensagens L1/L2/L3 em `checkAndMarkForCompaction`

**O que NÃO trazer:**
- Vertex AI routing (OneBrain chama APIs diretas, que é mais simples e mais rápido)
- Cloud-side state persistence (OneBrain é local-first)

---

### 3.2 Skills System

**Antigravity — Como funciona:**

Skills são **global constraints** — não funções chamadas, mas convicções injetadas no context window.

**3 tipos:**
1. **Static:** Carregadas no início de toda sessão. Scan do workspace detecta keywords na `description` do SKILL.md e carrega automaticamente. Custo de tokens declarado via `STATIC_CREDIT`.
2. **Contextual/JIT:** Manifest (nome + description curta) presente no system prompt. Agent decide quando fazer `view_file` do SKILL.md completo baseado na intent do usuário. Carregamento lazy = economia de tokens.
3. **Manual:** Ativadas via slash command explícito pelo usuário.

**Formato SKILL.md:**
```yaml
---
name: db-security-expert
description: Database security patterns, SQL injection prevention, parameterized queries.
type: contextual
priority: 8
triggers: [.sql, queries/, repository/]
---
# Conteúdo completo da skill...
```

**OneBrain atual:**
```typescript
// skills só via slash command → SQLite lookup
function replaceSlashSkillReference(content: string, skills: Skill[]) { ... }
```

Skills são opacas ao agente — não aparecem no system prompt. Sem JIT loading. Sem workspace scan. Sem `STATIC_CREDIT` para orçamento de tokens.

**Gap:**
- Agente não conhece skills disponíveis (não está no system prompt)
- Sem semantic intent matching — skills só ativadas por comando explícito do usuário
- Skills em SQLite = não versionável por git, não editável manualmente

**O que trazer:**
- Skills em `.agents/skills/<name>/SKILL.md` (filesystem, versionável)
- `skills_loader.ts`: scan + fuse.js fuzzy match contra descriptions
- Manifest XML injetado no system prompt antes do loop
- Tool `load_skill` — agent carrega SKILL.md completo quando detecta relevância
- Static skills: carregadas antes do loop sem tool call

**O que NÃO trazer:**
- `STATIC_CREDIT` (billing feature do Antigravity, não aplicável ao OneBrain)
- Workspace contamination (monitorar se skills de projeto contaminam contexto geral)

---

### 3.3 Knowledge Items / RAG / Memory

**Antigravity — Como funciona:**

Knowledge Items são a **primeira fonte de verdade** sobre um repositório — chegam antes de qualquer leitura de disco, antes de qualquer suposição do agente.

**KI Priority Absolute Rule:**
> KIs documentados no projeto sobrepõem suposições do agente independente de melhores práticas externas.

Se um KI diz "use Zod para validação", o agente nunca sugere Yup — mesmo que Yup seja "melhor" em benchmarks externos.

**Pipeline técnico:**
```
Workspace → tree-sitter (parse AST) → chunking semântico
                                     ↓
                              all-MiniLM-L6-v2 (embeddings locais, 384d)
                                     ↓
                              Vector store local
                                     ↓
Query → Hybrid search (semântico + ripgrep lexical) → top-K chunks → Agent context
```

**Filesystem:**
```
~/.antigravity/knowledge/<uuid>/
├── metadata.json    ← type, authority, title, tags, timestamps
└── artifacts/
    └── content.md   ← o conhecimento em si
summaries.json       ← índice rápido para busca sem embeddings
```

**4 tipos por authority:** `workspace`, `user`, `mcp` (session), `system` (global hardcoded)

**OneBrain atual:**
- Compaction (`enableContextCompaction`) = token compression, **não memória semântica**
- Zero cross-session memory
- Cada sessão começa do zero

**Gap:**
- OneBrain perde todo o contexto arquitetural entre sessões
- Sem RAG — agente reinfere padrões a cada conversa
- Sem "KI Priority Absolute" — agente pode contradizer decisões tomadas em sessões anteriores

**O que trazer:**
- KI store filesystem em `.dyad/knowledge/` (sem migration SQLite)
- `knowledge_store.ts`: CRUD + fuse.js search no summaries.json (v1 sem embeddings)
- Tools: `create_knowledge_item`, `search_knowledge`
- Top-3 KIs relevantes injetados no system prompt antes do loop
- Tags XML: `<dyad-ki-created>`, `<dyad-ki-retrieved>`

**O que NÃO trazer:**
- tree-sitter parsing (custo de implementação alto para v1; fuse.js lexical é suficiente)
- all-MiniLM-L6-v2 embeddings (Electron bundle size; adicionar em v2 se necessário)
- Vertex AI embeddings (cloud dependency, viola local-first)

**Upgrade path v2:**
- Adicionar `@xenova/transformers` (WASM, roda no Electron main process) para embeddings locais
- Hybrid search: fuse.js lexical + WASM embeddings semântico

---

### 3.4 DAG / Cascade / Trajectory

**Antigravity — Como funciona:**

A DAG não é definida explicitamente — ela emerge da execução sequencial de **CortexSteps** dentro de uma **Cascade**.

```
Cascade (cascadeId único)
  └─ CortexStep[0]: view_file (type: RETRIEVE, status: SUCCESS, 45ms)
  └─ CortexStep[1]: run_command (type: SHELL, status: SUCCESS, 1200ms)
  └─ CortexStep[2]: write_file (type: MODIFY, status: SUCCESS, 89ms)
  └─ CortexStep[3]: view_file (type: RETRIEVE, status: ERROR, 12ms)
```

A **Trajectory** é a DAG materializada com timing completo + artifacts por step. Persiste em SQLite com polling por `GetCascadeTrajectorySteps`.

**UI:** dagre-d3-es renderiza a Trajectory como grafo visual. Nós coloridos por status (pending=cinza, running=azul, success=verde, error=vermelho). Time scrubber permite replay de qualquer ponto.

**OneBrain atual:**
- `onStepFinish` registra apenas tokens — sem dados estruturados por step
- Zero histórico de execução estruturado
- Zero visualização

**Gap:**
- Sem DAG = sem auditabilidade do que o agente fez
- Sem Trajectory = sem capacidade de replay ou revert
- Sem visualização = UX opaco para execuções complexas

**O que trazer:**
- `TrajectoryRecorder` — filesystem `.dyad/trajectories/<chatId>-<reqId>.trajectory.json`
- Hook no `onStepFinish` existente para capturar toolName, input hash, durationMs, status
- `TrajectoryDagView.tsx` com `dagre-d3-es` (adicionar dependência: ~120KB)
- Side panel `TrajectoryPanel.tsx` — acesso via botão no ChatHeader

**O que NÃO trazer:**
- Polling gRPC `GetCascadeTrajectorySteps` (protocolo proprietário; usar IPC nativo do Electron)
- Time scrubber de replay no v1 (complexidade alta; adicionar em v2)
- 160+ tipos de CortexStep (OneBrain usa tool set do AI SDK; mapear tool calls para tipos é suficiente)

---

### 3.5 Terminal / PTY Security

**Antigravity — Como funciona:**

Todos os comandos passam por PTY via `node-pty`, nunca pipe-based spawn:
- Cores e progress bars funcionam nativamente
- REPLs interativos (`python -i`, `node`, `psql`) funcionam
- `sudo`/`ssh` prompts funcionam

**Z0 Security Model:**
```typescript
enum Z0Mode {
  EAGER = "eager",   // executa imediatamente, sem confirmação
  OFF = "off",       // nunca executa
  DEFAULT = "default" // pergunta antes de executar
}
```

Allowlist/denylist por comando. `Strict Mode` bloqueia qualquer comando não na allowlist. Override framework com 39 USS keys para configuração granular.

**OneBrain atual:**
- `child_process.spawn` com pipe (sem PTY)
- Sem modelo de segurança formal

**O que trazer:**
- `node-pty` integration (já é dependência comum em Electron apps)
- Z0-inspired security model: `eager | confirm | block` por categoria de comando
- Allowlist configurável em settings

---

### 3.6 UX / Layout

**Antigravity — Como funciona:**

- **8-screen onboarding wizard:** configura modelo, conecta git, escolhe modo de agente (Automático/Padrão/Formulário/Personalizado), configura terminal
- **Agent panel separado da janela principal:** `AgentPanel` como side panel redimensionável
- **Tab Jump:** `Ctrl+Alt+Tab` para navegar entre arquivos mencionados na conversa
- **@ Mention com ContextScope:** `@arquivo`, `@pasta`, `@url`, `@git:branch`

**O que trazer:**
- `@ mention` com scope explícito — melhora significativamente a qualidade do contexto
- Tab Jump navigation — QoL feature de alto impacto
- Agent panel como side panel redimensionável (hoje é embedded)

---

### 3.7 O que definitivamente NÃO trazer

| Feature | Motivo |
|---------|--------|
| Google OAuth + Vertex AI routing | OneBrain é local-first com API keys diretas. Vertex add latência e custo. |
| Protobuf + gRPC-Connect | AI SDK já fornece streaming adequado. Overhead de implementação alto, zero ganho. |
| Clearcut telemetry | OneBrain pode usar electron-log local. Telemetria cloud viola privacidade local-first. |
| Unleash feature flags | 30+ flags para produto SaaS. OneBrain tem 5-10 flags locais. `enableXxx` booleans são suficientes. |
| STATIC_CREDIT billing | Feature de billing do Antigravity (produto SaaS). Não aplicável. |
| Cloud state persistence | OneBrain é local-first. Estado no filesystem local. |

---

## 4. Ordem de Implementação Recomendada

```
Sprint 1 (Impacto máximo, risco mínimo):
  ├─ Brain State Machine (6 estados) + BrainStateIndicator UI
  └─ TrajectoryRecorder (filesystem, sem UI)

Sprint 2 (Reutilização de contexto):
  ├─ Skills System (filesystem + fuse.js + tool load_skill)
  └─ Knowledge Items v1 (fuse.js lexical, sem embeddings)

Sprint 3 (UX e segurança):
  ├─ DAG Visualization (dagre-d3-es)
  ├─ PTY terminal (node-pty)
  └─ Z0-inspired security model

Sprint 4 (Avançado):
  ├─ @ Mention com ContextScope
  ├─ Tab Jump navigation
  └─ KI embeddings v2 (@xenova/transformers WASM)
```

---

## 5. Critérios de Validação

Para cada sprint, os critérios de sucesso são:

```bash
npm run test        # 206 testes existentes passam (sem regressão)
npm run typecheck   # TypeScript strict sem erros
npm run lint        # Biome sem warnings

# Sprint 1:
# - Prompt complexo → BrainStateIndicator mostra estado em tempo real
# - .dyad/trajectories/<chatId>-<reqId>.trajectory.json criado após execução

# Sprint 2:
# - Criar .agents/skills/test/SKILL.md → manifest aparece no system prompt (log)
# - create_knowledge_item em conversa → .dyad/knowledge/ criado
# - Nova conversa → KI top-3 injetado no system prompt automaticamente

# Sprint 3:
# - Abrir TrajectoryPanel → grafo dagre-d3-es renderizado por chat
# - Comando com PTY → cores e progress bars funcionando
```

---

*Corpus: 52 docs `docs-antigravity/mapping/` | Análise: 2026-04-01*

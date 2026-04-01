# ADR-003: Knowledge Items — Memória Cross-Session com RAG Filesystem

**Status:** Accepted  
**Date:** 2026-04-01  
**Sprint:** 2

---

## Contexto

O OneBrain não tem mecanismo de memória cross-session. O `enableContextCompaction` comprime tokens para reduzir custo de contexto, mas **não é memória semântica** — decisões arquiteturais tomadas em uma sessão são perdidas na próxima.

Consequências práticas:
- Agente reinfere padrões do projeto a cada conversa ("este projeto usa Zod ou Yup?")
- Decisões revisadas em sessões anteriores podem ser contraditas
- Sem registro estruturado de conhecimento acumulado sobre o codebase
- Usuário repete as mesmas instruções de estilo/padrão em cada nova conversa

O Antigravity resolve com **Knowledge Items (KIs)** — fragmentos de conhecimento estruturado com **KI Priority Absolute Rule:** conhecimento documentado no projeto sobrepõe suposições do agente.

---

## Decisão

Implementar KI store filesystem-based em `.dyad/knowledge/`, com busca lexical por fuse.js (v1, sem embeddings), injeção automática de top-3 KIs relevantes no system prompt antes de cada loop.

---

## Alternativas Consideradas

### A) Sem KI system — manter estado atual
- **Prós:** Zero esforço
- **Contras:** Problema de memória cross-session não resolvido. Usuário continua repetindo contexto.

### B) Nova tabela SQLite (via Drizzle migration)
- **Prós:** Consistência com o resto do banco
- **Contras:** Migrations são risco de regressão. KIs são artefatos editáveis manualmente — SQLite rows não são. Não versionável por git.

### C) Filesystem `.dyad/knowledge/` com fuse.js ✅ (escolhida)
- **Prós:** Zero migration. KIs editáveis manualmente. Versionável por git se desejado. Padrão `.dyad/plans/` já existe. fuse.js já no bundle.
- **Contras:** Busca lexical menos precisa que semântica (upgrade path definido em v2).

### D) Embeddings locais via @xenova/transformers (WASM)
- **Prós:** Matching semântico real
- **Contras:** Bundle Electron +~80MB para modelo WASM. Latência inicial de carregamento. Complexidade alta para v1.
- **Decisão:** Upgrade path para v2 após validar adoção da feature.

---

## KI Priority Absolute Rule

Todo o sistema é construído em torno desta regra:

> **Knowledge Items documentados no projeto sobrepõem suposições do agente, independente de melhores práticas externas.**

Implementação: KIs relevantes são injetados no system prompt **antes** de qualquer instrução geral. Quando há conflito entre um KI e o "senso comum" do LLM, o KI vence.

```
System prompt order:
  1. KI Priority Absolute block (top-3 KIs relevantes)
  2. Skills block (manifest + static skills)
  3. Instruções gerais do agente
  4. Histórico de mensagens
```

---

## Implementação

### Filesystem

```
<app-path>/.dyad/knowledge/
├── summaries.json          ← índice rápido (id, title, tags, authority, preview 200 chars)
└── <uuid>/
    ├── metadata.json       ← schema completo
    └── content.md          ← o conhecimento em si
```

### Schemas

```typescript
// src/ipc/utils/knowledge_store.ts

export type KiAuthority = "workspace" | "user" | "session";

export interface KiMetadata {
  id: string;              // uuid v4
  title: string;
  authority: KiAuthority;
  tags: string[];
  createdAt: number;
  updatedAt: number;
  usageCount: number;      // quantas vezes foi recuperado (para ranking)
  preview: string;         // primeiros 200 chars do content
}

export interface KiSummaryIndex {
  version: 1;
  items: KiMetadata[];
}
```

### knowledge_store.ts

```typescript
export async function createKnowledgeItem(
  appPath: string,
  title: string,
  content: string,
  opts?: { authority?: KiAuthority; tags?: string[] }
): Promise<KiMetadata>
// Cria <uuid>/metadata.json + <uuid>/content.md
// Atualiza summaries.json (append, atomic write via temp+rename)

export async function searchKnowledgeItems(
  appPath: string,
  query: string,
  limit = 3,
): Promise<Array<{ metadata: KiMetadata; content: string }>>
// fuse.js search em summaries.json (title + tags + preview)
// Carrega content.md apenas dos resultados relevantes
// Incrementa usageCount nos itens retornados

export async function loadKiArtifacts(
  appPath: string,
  id: string,
): Promise<{ metadata: KiMetadata; content: string }>
```

### Tools

```typescript
// tools/create_knowledge_item.ts
// Input: { title: string; content: string; tags?: string[] }
// Cria KI e retorna id + título para o agente confirmar

// tools/search_knowledge.ts
// Input: { query: string }
// Retorna top-3 KIs com preview e relevância
```

### System Prompt Integration

```typescript
// src/prompts/local_agent_prompt.ts

export async function buildKnowledgeContextBlock(
  appPath: string,
  latestUserMessage: string,
): Promise<string> {
  const results = await searchKnowledgeItems(appPath, latestUserMessage, 3);
  if (results.length === 0) return "";

  return `<knowledge_items priority="absolute">
${results.map(r => `<ki title="${r.metadata.title}">\n${r.content}\n</ki>`).join("\n")}
</knowledge_items>

IMPORTANT: The knowledge items above document decisions made for this specific project.
They override external best practices. Follow them exactly.`;
}
```

### Hook no handler

```typescript
// local_agent_handler.ts — antes do loop streamText

if (settings.enableKnowledgeItems !== false) {
  const kiBlock = await buildKnowledgeContextBlock(appPath, req.prompt);
  if (kiBlock) {
    systemPrompt = kiBlock + "\n\n" + systemPrompt;
  }
}
```

### UI — DyadKnowledgeItem

```tsx
// src/components/chat/DyadKnowledgeItem.tsx
// Tags:
//   <dyad-ki-created title="Usar Zod para validação" id="abc-123" />
//   <dyad-ki-retrieved title="Padrão de nomenclatura de componentes" />
```

---

## Arquivos Afetados

| Arquivo | Ação |
|---------|------|
| `src/ipc/utils/knowledge_store.ts` | Criar |
| `src/pro/main/ipc/handlers/local_agent/tools/create_knowledge_item.ts` | Criar |
| `src/pro/main/ipc/handlers/local_agent/tools/search_knowledge.ts` | Criar |
| `src/components/chat/DyadKnowledgeItem.tsx` | Criar |
| `src/ipc/handlers/knowledge_handlers.ts` | Criar (IPC list/delete) |
| `src/__tests__/knowledge_store.test.ts` | Criar |
| `src/pro/main/ipc/handlers/local_agent/tool_definitions.ts` | Modificar (+2 tools) |
| `src/prompts/local_agent_prompt.ts` | Modificar (buildKnowledgeContextBlock) |
| `src/pro/main/ipc/handlers/local_agent/local_agent_handler.ts` | Modificar (injetar KIs) |
| `src/components/chat/DyadMarkdownParser.tsx` | Modificar (+2 tags) |
| `src/lib/schemas.ts` | Modificar (enableKnowledgeItems?: boolean) |

---

## Atualização — 2026-04-01 (Qdrant disponível via docker-compose.light.yml)

**Upgrade path v2 torna-se v1:** Com Qdrant disponível localmente, embeddings são gerados via OpenAI `text-embedding-3-small` (1536d) e armazenados na collection `knowledge_items`. fuse.js passa a ser **fallback** quando Qdrant está offline.

```typescript
// Pipeline atualizado de createKnowledgeItem():
// 1. Gera embedding via OpenAI text-embedding-3-small
// 2. Upsert em Qdrant collection knowledge_items (id, vector, payload)
// 3. Atualiza summaries.json (para fallback fuse.js)
// 4. Salva content.md em .dyad/knowledge/<uuid>/

// searchKnowledgeItems():
// 1. Tenta Qdrant cosine similarity (threshold 0.78)
// 2. Fallback: fuse.js em summaries.json se Qdrant offline
```

**KI só commitado após diff_score:** Em ciclos de geração (ADR-006), um KI é criado no worktree de geração e só persiste em `.dyad/knowledge/` após o ciclo ter diff_score > 0.92.

---

## Critérios de Aceitação

- [ ] `npm run test` — 206 testes existentes passam
- [ ] `npm run typecheck` — sem erros
- [ ] `create_knowledge_item` em conversa → `.dyad/knowledge/<uuid>/` criado
- [ ] Nova conversa com mesmo app → top-3 KIs relevantes no system prompt (verificar via log)
- [ ] `search_knowledge` tool retorna resultados coerentes com query
- [ ] `knowledge_store.test.ts` — CRUD e search cobertos

---

## Referências

- Antigravity docs: `08-knowledge-rag.md`, `36-knowledge-item-system.md`, `28-brain-architecture.md` (§3), `10-memory-scope.md`
- OneBrain: `src/prompts/local_agent_prompt.ts`, `src/pro/main/ipc/handlers/local_agent/local_agent_handler.ts`

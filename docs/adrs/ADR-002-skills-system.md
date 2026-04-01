# ADR-002: Skills System — JIT Loading com Filesystem e fuse.js

**Status:** Accepted  
**Date:** 2026-04-01  
**Sprint:** 2

---

## Contexto

O sistema de skills atual do OneBrain opera exclusivamente via slash commands que resolvem para conteúdo em SQLite:

```typescript
// local_agent_handler.ts
function replaceSlashSkillReference(content: string, skills: Skill[]) {
  // substitui /skill-name por conteúdo do banco
}
```

Problemas:
1. **Skills são opacas ao agente:** Não aparecem no system prompt. O agente não sabe quais skills existem até o usuário digitar `/`.
2. **Sem intent matching:** Skills só ativadas por comando explícito. Se o usuário está trabalhando com SQL mas não digitou `/db-security`, o agente não carrega a skill relevante.
3. **Não versionável:** Skills em SQLite não podem ser commitadas no git do projeto, revisadas em PR, ou compartilhadas entre times.
4. **Sem tipos:** Não existe distinção entre skills que devem estar sempre presentes (governance) e skills carregadas sob demanda (domain expertise).

O Antigravity resolve isso com skills em filesystem (`.agents/skills/`), manifest no system prompt, e JIT loading por intent matching.

---

## Decisão

Implementar sistema de skills filesystem-based com 3 tipos (Static, Contextual/JIT, Manual), manifest XML no system prompt, e tool `load_skill` para carregamento explícito pelo agente.

---

## Alternativas Consideradas

### A) Manter sistema atual (SQLite + slash commands)
- **Prós:** Zero esforço
- **Contras:** Opacidade permanente. Sem JIT. Não versionável.

### B) Embeddings para intent matching
- **Prós:** Matching semântico superior
- **Contras:** Requer infra de embeddings (aumenta bundle Electron). Latência extra para scan. Overkill para v1.

### C) fuse.js fuzzy match contra descriptions ✅ (escolhida)
- **Prós:** fuse.js já presente no bundle (`^7.1.0`). Zero nova dependência. Suficiente para intent matching v1.
- **Contras:** Matching lexical pode falhar em sinônimos distantes (mitigado por descriptions bem escritas).

### D) Regex/keyword matching
- **Prós:** Mais simples que fuse.js
- **Contras:** Frágil, não escala para múltiplas skills

---

## Implementação

### Formato SKILL.md

```yaml
---
name: react-patterns
description: React component patterns, hooks best practices, performance optimization.
type: contextual        # static | contextual | manual
priority: 7             # 1-10, usado para ordenar no manifest
triggers: [.tsx, components/]  # extensões/paths que aumentam relevância
---
# Conteúdo da skill...

## Regras
- Sempre usar React.memo em componentes puros com props complexas
- Preferir composição a herança
- useCallback para callbacks passados como props
```

**Tipos:**
- `static` — carregada no início de toda sessão (governance, invariants do projeto)
- `contextual` — manifest no system prompt, agente decide quando carregar via `load_skill`
- `manual` — não aparece no manifest, carregada só via slash command `/skill-name`

### Estrutura de diretórios

```
<app-path>/
└── .agents/
    └── skills/
        ├── react-patterns/
        │   └── SKILL.md
        ├── db-security/
        │   └── SKILL.md
        └── project-governance/
            └── SKILL.md     ← type: static
```

### skills_loader.ts

```typescript
// src/ipc/utils/skills_loader.ts

export interface SkillManifestEntry {
  name: string;
  description: string;
  type: "static" | "contextual" | "manual";
  priority: number;
  triggers: string[];
  path: string;  // caminho absoluto do SKILL.md
}

export async function loadSkillManifest(appPath: string): Promise<SkillManifestEntry[]>
// glob .agents/skills/**/*.md → parse frontmatter → retorna manifest

export function matchSkillsForIntent(
  manifest: SkillManifestEntry[],
  userPrompt: string,
  activeFile?: string,
): SkillManifestEntry[]
// fuse.js match contra descriptions + trigger check em activeFile

export function getStaticSkills(manifest: SkillManifestEntry[]): SkillManifestEntry[]
// filtra type === "static"
```

### System Prompt Integration

```typescript
// src/prompts/local_agent_prompt.ts

export function buildSkillsBlock(manifest: SkillManifestEntry[]): string {
  const contextual = manifest.filter(s => s.type === "contextual");
  if (contextual.length === 0) return "";

  return `<available_skills>
${contextual.map(s => `<skill name="${s.name}" priority="${s.priority}">${s.description}</skill>`).join("\n")}
</available_skills>

When you detect that a skill is relevant to the current task, use the load_skill tool to load its full content.`;
}
```

### Tool load_skill

```typescript
// src/pro/main/ipc/handlers/local_agent/tools/load_skill.ts

// Input: { skillName: string }
// Ação: lê .agents/skills/<skillName>/SKILL.md e retorna conteúdo
// Output: conteúdo completo do SKILL.md como tool result
```

### Hook no handler

```typescript
// local_agent_handler.ts — antes do loop streamText

if (settings.enableSkills !== false) {
  const manifest = await loadSkillManifest(appPath);
  const staticSkills = getStaticSkills(manifest);

  // Carregar static skills no system prompt
  for (const skill of staticSkills) {
    const content = await fs.readFile(skill.path, "utf-8");
    systemPrompt += `\n\n<skill name="${skill.name}">\n${content}\n</skill>`;
  }

  // Adicionar manifest de contextual skills ao system prompt
  systemPrompt += "\n\n" + buildSkillsBlock(manifest);
}
```

### UI — DyadSkillLoaded

```tsx
// src/components/chat/DyadSkillLoaded.tsx
// Tag: <dyad-skill-loaded name="react-patterns" />
// Render: badge visual "Skill carregada: react-patterns"
```

---

## Arquivos Afetados

| Arquivo | Ação |
|---------|------|
| `src/ipc/utils/skills_loader.ts` | Criar |
| `src/pro/main/ipc/handlers/local_agent/tools/load_skill.ts` | Criar |
| `src/components/chat/DyadSkillLoaded.tsx` | Criar |
| `src/__tests__/skills_loader.test.ts` | Criar |
| `src/prompts/local_agent_prompt.ts` | Modificar (buildSkillsBlock) |
| `src/pro/main/ipc/handlers/local_agent/local_agent_handler.ts` | Modificar (static skills + manifest) |
| `src/pro/main/ipc/handlers/local_agent/tool_definitions.ts` | Modificar (registrar load_skill) |
| `src/components/chat/DyadMarkdownParser.tsx` | Modificar (tag dyad-skill-loaded) |
| `src/ipc/handlers/gitignoreUtils.ts` | Modificar (adicionar .agents/ ao gitignore do app) |
| `src/lib/schemas.ts` | Modificar (enableSkills?: boolean) |

---

## Feature Flag

```typescript
enableSkills: z.boolean().optional(),
```

Default: `undefined` (funciona como `true`).

---

## Workspace Contamination — Risco Identificado

**Risco:** Skills de um projeto podem contaminar o contexto de perguntas meta (sobre o OneBrain em si, sobre Antigravity, etc.). O Antigravity tem esse mesmo problema — o doc `37-skill-system-complete.md` documenta o fenômeno como "workspace contamination".

**Mitigação v1:** Skills com `type: static` devem ter descriptions precisas e não genéricas. Skills de governance só ativadas no workspace correto.

---

## Critérios de Aceitação

- [ ] `npm run test` — 206 testes existentes passam
- [ ] `npm run typecheck` — sem erros
- [ ] Criar `.agents/skills/test/SKILL.md` no app → manifest aparece no system prompt (verificar via log)
- [ ] Agente chama `load_skill` quando tarefa é relevante → tag `dyad-skill-loaded` renderizada na UI
- [ ] Skills `type: static` carregadas antes do primeiro tool call
- [ ] `skills_loader.test.ts` — scan, match e static filter cobertos

---

## Atualização — 2026-04-01 (ADR-005 + ADR-006)

**Intent matching:** Com Qdrant disponível (docker-compose.light.yml), o matching de skills contextual migra de fuse.js para **Qdrant semantic similarity**:

```typescript
// v1: fuse.js (fallback quando Qdrant indisponível)
// v2: Qdrant collection skills_manifest com embeddings text-embedding-3-small
//     cosine similarity contra description + triggers de cada skill
//     threshold: 0.75 (mais preciso que fuse.js threshold 0.6)
```

**Skill validation em worktree:** Antes de injetar uma static skill no system prompt, o sistema valida que o SKILL.md está bem-formado em um worktree de validação (leve — sem npm test completo).

**GPT-4o gera skills:** O pipeline de geração (ADR-006) pode criar novas skills como output de um ciclo — GPT-4o gera o SKILL.md, Codex valida o frontmatter, Claude aprova antes do commit.

## Referências

- Antigravity docs: `02-dag.md` (Skills section), `37-skill-system-complete.md`
- OneBrain: `src/pro/main/ipc/handlers/local_agent/local_agent_handler.ts`
- OneBrain: `src/prompts/local_agent_prompt.ts`
- [ADR-005](ADR-005-git-worktree-pipeline.md) — validação de skills em worktree
- [ADR-006](ADR-006-multimodel-orchestration.md) — GPT-4o como gerador de skills

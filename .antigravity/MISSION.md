# MISSÃO ANTIGRAVITY — SIS Alpha (Skills Intelligence System)

## MODO: EXECUTION — Planning Mode ativado

## CONTEXTO GERAL
OneBrain é um app Tauri 2.10 (React 19 + Rust). O SIS é o motor de auto-evolução de skills.
14 módulos backend já existem (~9.170 LOC). Faltam: logger real, atoms de estado, hooks, dashboard UI, e 2 bug fixes.

## ESTADO ATUAL
- `tauri_plugin_log` já inicializado no Rust (src-tauri/src/lib.rs:208)
- Frontend usa stub noop para electron-log (src/stubs/electron-log.ts)
- State: Jotai atoms em src/atoms/ (11 arquivos)
- Hooks: src/hooks/ (70+ hooks, padrão useXxx.ts)
- SIS engines: src/pro/main/ipc/handlers/local_agent/ (14 arquivos)
- skills_loader: src/ipc/utils/skills_loader.ts (183 LOC)
- `.agents/skills/` NÃO existe — skills_loader não tem dados pra carregar

## BLOCOS DE EXECUÇÃO (4 blocos, ordem obrigatória)

---

### BLOCO A — Foundation: Logger + Skills Samples

**A1. Instalar @tauri-apps/plugin-log**
```bash
npm install @tauri-apps/plugin-log
```

**A2. Criar src/lib/logger.ts**
Logger wrapper que substitui o stub noop. Deve:
- Importar de `@tauri-apps/plugin-log` (info, warn, error, debug, trace)
- Exportar interface compatível com electron-log (`log.info()`, `log.warn()`, `log.scope("name")`)
- Fallback para console.log se plugin não disponível (dev mode)
- Scope retorna um logger com prefix

**A3. Atualizar vite.config.mts**
- Manter alias `electron-log` → mas apontar para `src/lib/logger.ts` ao invés de `src/stubs/electron-log.ts`
- O stub antigo permanece como referência mas não é mais usado

**A4. Criar .agents/skills/ com 5 samples**

Criar diretório `.agents/skills/` na raiz do projeto com 5 SKILL.md files:

```
.agents/skills/
├── code-review/SKILL.md
├── refactor-extract/SKILL.md
├── test-generator/SKILL.md
├── security-audit/SKILL.md
└── doc-writer/SKILL.md
```

Cada SKILL.md segue este schema:
```yaml
---
name: <skill-name>
description: <1 linha>
type: static | contextual | manual
priority: 1-10
triggers:
  - <regex ou keyword>
---

## Objetivo
<1-2 parágrafos>

## Quando usar
<lista de condições>

## Como executar
<steps numerados>

## Output esperado
<formato do resultado>
```

Skills sample com conteúdo realista (não placeholder):
1. **code-review** — analisa diff, checa OWASP, sugere fixes. type: contextual, priority: 8, triggers: ["review", "PR"]
2. **refactor-extract** — extrai função/componente de código duplicado. type: manual, priority: 5, triggers: ["extract", "refactor"]
3. **test-generator** — gera testes unitários para arquivo. type: contextual, priority: 7, triggers: ["test", "coverage"]
4. **security-audit** — SAST superficial (XSS, injection, secrets). type: static, priority: 9, triggers: ["security", "audit"]
5. **doc-writer** — gera JSDoc/TSDoc para exports. type: manual, priority: 4, triggers: ["doc", "jsdoc"]

---

### BLOCO B — State Layer: Atoms + Hooks + Interceptor

**B1. Criar src/atoms/skillsAtom.ts**
```typescript
import { atom } from "jotai";
// Importar SkillEntry, SkillManifest de src/ipc/utils/skills_loader.ts

// Estado das skills carregadas
export const skillsManifestAtom = atom<SkillManifest | null>(null);
// Skill selecionada no dashboard
export const selectedSkillAtom = atom<string | null>(null);
// Loading state
export const skillsLoadingAtom = atom<boolean>(false);
// Filtro de busca
export const skillsSearchAtom = atom<string>("");
// Skills filtradas (derived atom)
export const filteredSkillsAtom = atom((get) => { /* filter logic */ });
// Interceptações
export const skillInterceptionsAtom = atom<SkillInterception[]>([]);
```

Seguir padrão exato dos atoms existentes (appAtoms.ts, chatAtoms.ts).

**B2. Criar src/hooks/useSkills.ts**
Hook que:
- Usa skillsAtom via useAtom
- Chama skills_loader no mount (via Tauri IPC ou direto se browser)
- Expõe: { skills, loading, error, reload, search, selectedSkill, selectSkill }
- Handle de erro gracioso (skills dir não existe → array vazio, não crash)

Seguir padrão dos hooks existentes (useSettings.ts, useChats.ts).

**B3. Criar src/hooks/useSkillInterceptor.ts**
Hook que intercepta execução de skills no chat:
- Recebe: { skillId, input, chatId }
- Registra: { skillId, input, output, timestamp, costUSD, latencyMs }
- Persiste via localStorage (v1 — Tauri command futuro)
- Exporta: useSkillInterceptor() que retorna { intercept, history, clearHistory }

---

### BLOCO C — Bug Fixes (2 bugs de correctude)

**C1. Fix extractFilePaths (auto_evolution_engine.ts:246)**

Bug: regex-only parser quebra com YAML aninhado. Linhas com indentação extra ou valores multi-linha geram paths vazios.

Arquivo: `src/pro/main/ipc/handlers/local_agent/auto_evolution_engine.ts`
Função: `extractFilePaths()` (linha 246)

Fix: Adicionar validação de path após extração:
```typescript
function extractFilePaths(taskSpec: string, section: string): string[] {
  const lines = taskSpec.split("\n");
  const sectionIdx = lines.findIndex((l) => l.trimStart().startsWith(section));
  if (sectionIdx < 0) return [];

  const paths: string[] = [];
  for (let i = sectionIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    const indent = line.length - line.trimStart().length;
    if (indent === 0 && line.trim() && !line.trim().startsWith("-")) break;
    const trimmed = line.trim();
    if (!trimmed.startsWith("-")) continue;
    const p = trimmed.replace(/^-\s*/, "").replace(/['"]/g, "").trim();
    if (p && p !== "[]" && !p.startsWith("#") && /[/\\.]/.test(p)) {
      paths.push(p);
    }
  }
  return paths;
}
```

**C2. Fix scoreAct baseline vazio (ooda_engine.ts:474)**

Bug: `scoreAct([], worktreePath)` com snapshot vazio → fallback 0.5 → pode promover código ruim.

Arquivo: `src/pro/main/ipc/handlers/local_agent/ooda_engine.ts`
Função: `scoreAct()` (linha 474)

Fix: Adicionar guard:
```typescript
async scoreAct(
  snapshotBefore: FileSnapshot[],
  appPath: string,
): Promise<DiffScore> {
  if (snapshotBefore.length === 0) {
    return { score: 0, reason: "empty_baseline", changedFiles: 0, additions: 0, deletions: 0 };
  }
  const snapshotAfter = await this.observe(appPath);
  return this.diffScoreEngine.score(snapshotBefore, snapshotAfter);
}
```

---

### BLOCO D — Skills Dashboard UI

**D1. Criar src/pages/skills-dashboard.tsx**
Página completa com:
- Header: "Skills Intelligence" + reload button
- Grid de SkillCards (nome, tipo, prioridade, triggers)
- Filtro por tipo (static/contextual/manual) + busca text
- Click em skill → detail panel lateral

**D2. Criar src/components/skills/SkillCard.tsx**
Card component:
- Ícone por tipo (Zap=static, Brain=contextual, Hand=manual) — lucide-react
- Nome, descrição, priority badge
- Triggers como tags
- Usar padrão OpsCommandCard.tsx como referência para styling

**D3. Criar src/components/skills/SkillDetail.tsx**
Detail panel:
- Markdown renderizado do SKILL.md content
- Metadata (frontmatter) em sidebar
- Execution history (últimas 10 interceptações do useSkillInterceptor)

**D4. Registrar rota no router**
Adicionar `/skills` no router (seguir padrão de ace-dashboard.tsx).
Adicionar link no sidebar com ícone Sparkles (lucide-react).

---

## REGRAS DE EXECUÇÃO

1. **TypeScript strict mode** — zero errors com `npx tsc --noEmit`
2. **Imports explícitos** — nunca `import *`, sempre named imports
3. **Jotai para state** — NÃO usar useState para estado global
4. **Logger novo** — usar `src/lib/logger.ts` nos arquivos novos, NÃO electron-log direto
5. **Não quebrar imports** — os 14 módulos SIS existentes devem continuar compilando
6. **Shadcn components** — usar Button, Card, Badge, Input dos components/ui existentes
7. **Lucide icons** — usar import { Icon } from "lucide-react"
8. **Sem console.log em prod** — usar logger
9. **Git: commits separados por bloco** — A, B, C, D

## VERIFICAÇÃO POR BLOCO

| Bloco | Verificação |
|-------|-------------|
| A | `npm run build` sem erros. Logger funciona. 5 SKILL.md criados em .agents/skills/. |
| B | `npx tsc --noEmit` zero errors. useSkills retorna skills do .agents/skills/. |
| C | extractFilePaths com YAML aninhado retorna paths válidos. scoreAct([]) retorna score=0. |
| D | /skills rota funciona. Cards renderizam. Detail mostra markdown. |

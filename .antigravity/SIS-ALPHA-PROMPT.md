# TASK: Unificar Settings — eliminar navegação duplicada

## Contexto do problema

A página Settings do OneBrain tem **duas navegações sobrepostas** que aparecem lado a lado:

1. **`src/components/SettingsList.tsx`** — sidebar do app (aparece quando o ícone Settings é clicado no sidebar principal). Tem 10 itens: General, Workflow, AI, Model Providers, Telemetry, Integrations, Agent Permissions, Tools (MCP), Experiments, Danger Zone.

2. **`src/pages/settings.tsx`** — sidebar INTERNO da página Settings (`SIDEBAR_ITEMS`, linha 85-134). Tem 8 itens: General, IA & Models, ACE Control, Policies, Infrastructure, Operations, Dev Tools, Advanced.

O resultado é **confuso**: duas colunas "Settings" lado a lado com taxonomias diferentes para as mesmas coisas. Uma diz "AI", outra diz "IA & Models". Uma tem "Integrations", outra tem "Dev Tools" para o mesmo conteúdo.

## Referência de design: Vercel Dashboard

Seguir o padrão de dashboards de grandes plataformas (Vercel, GitHub, Linear):
- **UMA única sidebar** de navegação à esquerda
- **Agrupamento por categoria** com labels de grupo (não itens soltos)
- **Conteúdo à direita** ocupa toda a área restante
- **Sem sidebar interno redundante** na página
- Visual limpo, sem duplicação de headers "Settings"

## Taxonomia unificada aprovada

Unificar as duas listas em UMA ÚNICA navegação com esta estrutura agrupada:

```
GENERAL
  ├── Appearance        → tema, zoom, idioma
  ├── Updates           → auto-update, release channel
  └── Runtime           → Node.js path, runtime mode, apps folder

AI & MODELS
  ├── Models            → providers, API keys (ProviderSettingsGrid)
  ├── Workflow          → auto-fix, chat mode, thinking budget, chat turns, context compaction
  └── Tools (MCP)       → MCP servers config (ToolsMcpSettings)

PLATFORM
  ├── ACE Control       → SecondBrain status, proposals, metrics
  ├── Policies          → governance levels, dynamic rules, elevations
  ├── Infrastructure    → CF tunnels, VPS status, datastores
  └── Operations        → OpsPanel (commands, logs, containers)

INTEGRATIONS
  ├── Dev Tools         → GitHub, Vercel, Supabase
  └── Telemetry         → analytics toggle

ADVANCED
  ├── Agent Permissions → auto-approve, security policies
  ├── Experiments       → feature flags, experimental toggles
  └── Danger Zone       → reset everything
```

## Arquivos a modificar

### 1. `src/lib/settingsSearchIndex.ts`
Manter `SECTION_IDS` e `SETTING_IDS` mas reorganizar:
- Atualizar `SECTION_IDS` para incluir todas as seções da taxonomia unificada (appearance, updates, runtime, models, workflow, toolsMcp, aceControl, policies, infrastructure, opsPanel, devTools, telemetry, agentPermissions, experiments, dangerZone)
- Atualizar `SETTINGS_SEARCH_INDEX` com os novos `sectionId` e `sectionLabel` corretos
- Remover IDs obsoletos que não existem mais como seções independentes (ex: `general` vira `appearance` + `updates` + `runtime`)

### 2. `src/components/SettingsList.tsx`
- Substituir a lista flat `SETTINGS_SECTIONS` por uma estrutura AGRUPADA com categorias
- Definir tipo `SettingsGroup = { category: string; sections: SettingsSection[] }`
- Adicionar labels de grupo (GENERAL, AI & MODELS, PLATFORM, INTEGRATIONS, ADVANCED)
- Renderizar com separadores visuais entre grupos: label de categoria com classe `text-xs uppercase text-muted-foreground tracking-wider mt-6 mb-2 px-3`
- Manter a funcionalidade de search (Fuse.js) intacta
- Manter `IntersectionObserver` para highlight da seção ativa
- Manter `scrollAndNavigateTo` funcional
- Remover o header duplicado `<h2>Settings</h2>` — já existe no contexto do sidebar

### 3. `src/pages/settings.tsx`
**Esta é a mudança principal:**
- **REMOVER** o `<aside>` sidebar interno completo (linhas 177-233 aproximadamente), incluindo:
  - O array `SIDEBAR_ITEMS` (linhas 85-134)
  - O `<aside className="w-72 ...">` e todo seu conteúdo
  - O `<h1>Settings</h1>` e botão `<ArrowLeft>` de voltar
  - A `<nav>` com os botões de navegação interna
- **MANTER** toda a área de conteúdo (a `<main>` com as seções)
- O layout da página muda: remover o `flex` que dividia aside+main, o conteúdo ocupa 100% da largura
- Garantir que cada seção de conteúdo tem um `id={}` que corresponde ao `SECTION_IDS` para o scroll-to funcionar
- Verificar se TODAS as funcionalidades das duas listas estão cobertas nas seções de conteúdo:
  - General (Appearance/Updates/Runtime) ✓ já existe
  - AI/Models ✓ já existe (AISettings)  
  - Workflow → verificar se existe como seção no conteúdo. Se não, extrair dos controles que estão espalhados (auto-fix, chat mode, thinking budget estão atualmente dentro de alguma seção)
  - Tools MCP ✓ já existe (ToolsMcpSettings)
  - ACE Control ✓ já existe
  - Policies ✓ já existe
  - Infrastructure ✓ já existe
  - Operations ✓ já existe (OpsPanel)
  - Dev Tools / Integrations ✓ já existe
  - Telemetry → verificar se tem seção própria no conteúdo
  - Agent Permissions → verificar se tem seção própria
  - Experiments → verificar se tem seção própria
  - Danger Zone ✓ já existe
- Limpar imports não utilizados após remoção do sidebar

### 4. `src/atoms/viewAtoms.ts`
- Nenhuma mudança necessária — `activeSettingsSectionAtom` continua funcionando

### 5. `src/components/app-sidebar.tsx`
- Nenhuma mudança necessária — `SettingsList` já é renderizado condicionalmente

## Regras de implementação

1. **NÃO criar arquivos novos** — modificar apenas os existentes listados acima
2. **NÃO perder funcionalidade** — todos os controles de settings devem continuar acessíveis
3. **NÃO mudar rotas** — `/settings` continua sendo a única rota
4. **NÃO quebrar TypeScript** — `npx tsc --noEmit` deve passar após as mudanças
5. **Manter i18n** — labels continuam suportando o padrão atual (en com labels pt-BR inline)
6. **Manter search** — Fuse.js search no SettingsList deve funcionar com a nova taxonomia
7. **Manter scroll-to** — clicar em uma seção no SettingsList deve scrollar até a seção correspondente no conteúdo
8. **Componentes UI**: usar shadcn existentes (src/components/ui/) + lucide-react icons
9. **State**: Jotai (padrão existente)

## Ordem de execução

1. Primeiro: atualizar `src/lib/settingsSearchIndex.ts` (nova taxonomia de IDs)
2. Segundo: atualizar `src/components/SettingsList.tsx` (navegação agrupada)
3. Terceiro: atualizar `src/pages/settings.tsx` (remover sidebar interno, ajustar layout)
4. Quarto: rodar `npx tsc --noEmit` para verificar
5. Quinto: testar visualmente — clicar em cada seção do SettingsList e verificar scroll

## Resultado esperado

Ao clicar em Settings no sidebar:
- **Coluna esquerda** (SettingsList no sidebar do app): navegação agrupada por categorias com visual limpo tipo Vercel
- **Coluna direita** (settings page content): conteúdo da seção, full-width, sem sidebar interno
- **Zero duplicação** de headers ou navegações
- Todas as 15 seções acessíveis e funcionais

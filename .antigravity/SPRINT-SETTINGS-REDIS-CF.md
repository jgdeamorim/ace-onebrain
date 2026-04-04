# SPRINT: Settings Polish + Redis Wire + CF Tunnel Prep

## Contexto
Recupere do ace-memory: search_nodes "OneBrain-ExecutionPlan" e "OneBrain-SettingsRefactor".
Leia .antigravity/PROVIDER-BENCHMARK-20260404.md para contexto de infra.

---

## BLOCO A — Settings: Scroll-to & Taxonomia (Prioridade CRÍTICA)

### Problema
settings.tsx tem seções ANINHADAS (workflow, providers, toolsMcp dentro de ai-settings; agentPermissions, experiments, dangerZone sem wrapper "advanced"). O SettingsList trata todas como irmãs. IntersectionObserver detecta o pai em vez do filho → scroll-to e activeSection quebrados.

### Solução
Refatorar settings.tsx para que CADA seção no SettingsList tenha um `<section id={SECTION_IDS.xxx}>` de nível top-level no conteúdo. Não aninhar.

**Arquivo:** `src/pages/settings.tsx`

1. Garantir que estas seções existam como `<section id="...">` top-level (não aninhadas):
   - `id="general-settings"` (Appearance, Updates, Runtime)
   - `id="ai-settings"` (Models, thinking budget, chat turns)
   - `id="workflow-settings"` (auto-fix, chat mode, notifications) — EXTRAIR de dentro de ai-settings
   - `id="provider-settings"` (ProviderSettingsGrid) — EXTRAIR de dentro de ai-settings
   - `id="tools-mcp"` (ToolsMcpSettings) — EXTRAIR de dentro de ai-settings
   - `id="ace-control"` (ACE status, proposals)
   - `id="policies"` (governance)
   - `id="infrastructure"` (infra cards)
   - `id="ops-panel"` (OpsPanel)
   - `id="integrations"` (GitHub, Vercel, Supabase)
   - `id="telemetry"` (telemetry toggle) — EXTRAIR para top-level
   - `id="agent-permissions"` (auto-approve, security)
   - `id="experiments"` (feature flags)
   - `id="danger-zone"` (reset)

2. Cada `<section>` deve ter um header com título e descrição (pattern: `<h2>` + `<p className="text-muted-foreground">`)

3. Remover wrapper "advanced-settings" — as 3 sub-seções ficam top-level

### Verificação
- Clicar em cada item do SettingsList → deve scrollar para a seção correta
- IntersectionObserver deve marcar o item ativo certo

---

## BLOCO B — Settings: i18n pt-BR

### Problema
10+ keys faltando em pt-BR. Labels hardcoded em inglês no ToolsMcpSettings e SettingsList.

### Solução
**Arquivo:** `src/i18n/locales/pt-BR/settings.json`

Adicionar keys faltantes:
```json
{
  "maxToolCallSteps": { "label": "Máximo de passos", "description": "..." },
  "contextCompaction": { "label": "Compactação de contexto", "description": "..." }
}
```

**Arquivo:** `src/components/settings/ToolsMcpSettings.tsx`
- Substituir "Environment Variables" → `t("settings:toolsMcp.envVars")`
- Substituir "Headers" → `t("settings:toolsMcp.headers")`
- Substituir "Ask"/"Always allow"/"Deny" → usar t()

**Arquivo:** `src/components/SettingsList.tsx`
- Category labels ("General", "AI & Models", etc.) — manter em inglês OU usar t() se padrão existir

---

## BLOCO C — Settings: MCP Visual (Estilo Antigravity)

### Problema
ToolsMcpSettings mostra lista básica sem indicadores visuais. Antigravity tem: status dot verde, contagem de tools, toggle por server.

### Solução
**Arquivo:** `src/components/settings/ToolsMcpSettings.tsx`

No card de cada server (linhas 462-570), adicionar:

1. **Status dot**: `<span className="w-2 h-2 rounded-full bg-green-500 inline-block" />` ao lado do nome
2. **Tool count badge**: `<span className="text-xs text-muted-foreground">{tools.length} tools</span>`
3. **Compact layout**: nome + status dot + tool count na mesma linha, toggle à direita
4. Mover form de "Add Server" para um collapsible ou dialog (não mostrar sempre)
5. Se `servers.length === 0`, mostrar empty state amigável

### Referência visual
```
┌─────────────────────────────────────────┐
│ 🟢 ace-memory          9 tools    [ON] │
│ 🟢 ace-mongodb          3 tools    [ON] │
│ 🟢 ace-redis            3 tools    [ON] │
│ 🟢 qdrant-ace           1 tool     [ON] │
│ 🟢 qdrant-antigravity   1 tool     [ON] │
│                                         │
│ [+ Add MCP Server]                      │
└─────────────────────────────────────────┘
```

---

## BLOCO D — Settings: Search Index Completo

### Problema
Infrastructure, Policies, ACE Control não têm items no search index. 3 settings faltam.

### Solução
**Arquivo:** `src/lib/settingsSearchIndex.ts`

Adicionar items faltantes ao `SETTINGS_SEARCH_INDEX`:
- ACE Control: "SecondBrain Status", "Proposals"
- Policies: "Governance Level", "Dynamic Rules"
- Infrastructure: "VPS Status", "Datastores", "CF Tunnels"
- Operations: "Run Commands", "View Logs"
- Settings faltantes: contextCompaction, maxToolCallSteps, nativeGit

---

## BLOCO E — Redis: Client Factory

### Problema
BudgetGuard e WorktreeManager aceitam `redis: null` mas nunca recebem client real. Gap detector cria client inline (sem pooling). Não existe factory centralizado.

### Solução

**Criar:** `src/pro/main/services/redis_client.ts` (~40 linhas)
```typescript
import { createClient, type RedisClientType } from "redis";

let _client: RedisClientType | null = null;

export async function getRedisClient(): Promise<RedisClientType | null> {
  if (_client?.isOpen) return _client;
  try {
    const { INFRA } = await import("@/config/infra");
    _client = createClient({ url: INFRA.redis.url });
    _client.on("error", (err) => console.error("[Redis]", err));
    await _client.connect();
    return _client;
  } catch {
    return null; // graceful degradation
  }
}
```

**Modificar:** onde BudgetGuard é instanciado (buscar no codebase `new BudgetGuard`) — passar `await getRedisClient()`.

**Modificar:** gap_detector.ts — substituir `createClient()` inline por `getRedisClient()`.

---

## BLOCO F — CF Tunnel: Preparação

### NÃO EXECUTAR — apenas gerar config file

**Criar:** `/home/webforge/.config/cloudflared/claude-bridge.yml`
```yaml
tunnel: <será preenchido após cloudflared tunnel create>
credentials-file: /home/webforge/.cloudflared/<tunnel-id>.json

ingress:
  - hostname: claude-bridge.progesta.com.br
    service: http://localhost:3099
  - service: http_status:404
```

**Criar:** `/home/webforge/.config/systemd/user/cloudflared-claude.service` (TEMPLATE, não ativar)
```ini
[Unit]
Description=Cloudflare Tunnel — Claude Bridge
After=network.target claude-bridge.service

[Service]
Type=simple
ExecStart=/usr/local/bin/cloudflared tunnel --config /home/webforge/.config/cloudflared/claude-bridge.yml run
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
```

---

## Ordem de execução
1. Bloco A (scroll-to fix) — CRÍTICO
2. Bloco C (MCP visual) — visual impact
3. Bloco B (i18n) — completude
4. Bloco D (search index) — completude
5. Bloco E (Redis factory) — infra
6. Bloco F (CF prep) — apenas config, não ativar

## Regras
- NÃO commitar — ajustes em progresso ao longo do dia
- `npx tsc --noEmit` após cada bloco (usar: source ~/.nvm/nvm.sh && npx tsc --noEmit)
- NÃO modificar model_router.ts (já commitado)
- NÃO modificar core.ts (já commitado)
- Salvar progresso no ace-memory após cada bloco

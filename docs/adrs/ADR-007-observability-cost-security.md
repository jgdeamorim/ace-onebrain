# ADR-007: Observability, Cost Control, Security & Resiliência

**Status:** Accepted  
**Date:** 2026-04-01  
**Sprint:** Pre-requisito (antes de qualquer implementação de pipeline)

---

## Contexto

Os ADRs 001-006 definem geração, validação e orquestração. Nenhum deles cobre o que acontece **ao redor** do pipeline:

- Quanto custa cada ciclo? Quem paga? Quando para?
- Quando Claude ou GPT-4o falham, o que acontece?
- Como as API keys são protegidas no bundle Electron?
- O código enviado aos LLMs contém secrets?
- Se o Electron fechar no meio de um ciclo, o que fica para trás?
- Como medir se GPT-4o está gerando código de qualidade crescente ou decrescente?

Sem respostas a essas perguntas, o sistema é uma caixa preta financeiramente perigosa e operacionalmente frágil.

---

## Decisões (11 itens consolidados)

---

## 1. Secrets Management — Keychain do OS via `keytar`

**Problema:** API keys (Claude, OpenAI) no `.env` + bundle Electron = risco de exposição via devtools, crash dumps, logs.

**Decisão:** Usar `keytar` (já disponível no Electron via `@electron/keytar`) para armazenar keys no keychain nativo do OS (Keychain no macOS, libsecret no Linux, Credential Manager no Windows).

```typescript
// src/ipc/utils/secrets_manager.ts
import keytar from "keytar";

const SERVICE = "OneBrain";

export async function setApiKey(account: "claude" | "openai", key: string) {
  await keytar.setPassword(SERVICE, account, key);
}

export async function getApiKey(account: "claude" | "openai"): Promise<string | null> {
  return keytar.getPassword(SERVICE, account);
}
```

**Regras:**
- Nenhuma API key em `.env`, `settings.json` ou qualquer arquivo em disco
- `.gitignore` já exclui `.env` — manter
- Keys rotacionadas no keychain sem rebuild do app
- Em CI/CD: keys via variáveis de ambiente do runner (nunca commitadas)

---

## 2. Budget Enforcement — Cost Ceiling por Ciclo e por Dia

**Problema:** Loop OODA com retries pode queimar budget sem controle.

**Decisão:** Redis como cost ledger. Verificação obrigatória antes de cada chamada LLM.

```typescript
// Estrutura Redis
ace:budget:onebrain:cycle:<cycleId>   → custo acumulado do ciclo atual (float, TTL 1h)
ace:budget:onebrain:daily:<YYYY-MM-DD> → custo acumulado do dia (float, TTL 25h)
ace:budget:onebrain:config             → { max_per_cycle: 0.50, max_per_day: 10.00 }
```

**Limites padrão configuráveis:**

| Limite | Default | Ação ao atingir |
|--------|---------|-----------------|
| `max_per_cycle_usd` | $0.50 | Abort ciclo + escalate usuário |
| `max_per_day_usd` | $10.00 | Pause sistema + alert Prometheus |
| `max_tokens_per_prompt` | 32K | Truncate + warn |
| `warn_at_percent` | 80% | Alert Redis + UI warning |

```typescript
// src/ipc/utils/budget_guard.ts
export async function checkBudget(
  redis: RedisClient,
  cycleId: string,
  estimatedCost: number,
): Promise<"ok" | "cycle_exceeded" | "daily_exceeded"> {
  const [cycleSpend, dailySpend, config] = await Promise.all([...]);
  if (cycleSpend + estimatedCost > config.max_per_cycle) return "cycle_exceeded";
  if (dailySpend + estimatedCost > config.max_per_day) return "daily_exceeded";
  return "ok";
}

export async function recordSpend(
  redis: RedisClient,
  cycleId: string,
  actualCost: number,
  model: string,
): Promise<void> {
  // incrbyfloat em cycle e daily keys
  // publica em ace:budget:alert se > warn_at_percent
}
```

---

## 3. Qdrant Collection Schemas

**Problema:** `docker-compose.light.yml` menciona 3 collections sem definir vetores, distância ou payload indexes.

**Decisão:** Schemas definidos em `docs/schemas/qdrant-collections.yaml` e inicializados por script `scripts/init-qdrant.ts` no primeiro startup.

| Collection | Dimensões | Distância | Payload obrigatório |
|------------|-----------|-----------|---------------------|
| `knowledge_items` | 1536 | Cosine | `workspace_id`, `authority`, `tags[]`, `title`, `preview` |
| `skills_manifest` | 1536 | Cosine | `workspace_id`, `name`, `type`, `priority`, `triggers[]` |
| `generation_history` | 1536 | Cosine | `cycleId`, `diff_score`, `model`, `spec_ref`, `timestamp` |

**Indexes obrigatórios** (para filtros sem full-scan):
```yaml
knowledge_items:
  - field: workspace_id  (keyword)
  - field: authority     (keyword)
  - field: tags          (keyword[])

skills_manifest:
  - field: workspace_id  (keyword)
  - field: type          (keyword)

generation_history:
  - field: diff_score    (float)
  - field: model         (keyword)
  - field: timestamp     (integer)
```

**Per-workspace isolation:** toda query ao Qdrant DEVE incluir `filter: { workspace_id: <current_app_id> }`. Sem filtro = erro. Regra enforçada no `knowledge_store.ts` e `skills_loader.ts`.

---

## 4. MCP Config — Descoberta automática pelo Dyad

**Problema:** O Dyad descobre MCP servers via arquivo de config. Sem ele, Qdrant e Redis não são acessíveis ao agente.

**Arquivo:** `.agents/mcp/mcp-config.json` (criado junto com o projeto)

Ver arquivo em: `.agents/mcp/mcp-config.json`

**Servers:**
- `onebrain-qdrant` → `@qdrant/mcp-server-qdrant` (oficial Qdrant)
- `onebrain-redis` → `mcp-redis` (community)

---

## 5. Observability Stack

### 5a. Langfuse — LLM Tracing + Cost + Quality

**Decisão:** Langfuse Cloud (não self-hosted) para v1 — evita PostgreSQL + ClickHouse no docker-compose. Self-hosted opcional via comentário no compose.

```typescript
// src/ipc/utils/langfuse_client.ts
import { Langfuse } from "langfuse";

export const langfuse = new Langfuse({
  publicKey: process.env.LANGFUSE_PUBLIC_KEY,
  secretKey: process.env.LANGFUSE_SECRET_KEY,
  baseUrl: process.env.LANGFUSE_HOST ?? "https://cloud.langfuse.com",
});

// Por ciclo OODA:
const trace = langfuse.trace({
  name: "ooda-cycle",
  metadata: { cycleId, workspaceId },
});

// Por chamada LLM:
const generation = trace.generation({
  name: "gpt4o-generation",
  model: "gpt-4o",
  input: prompt,
  output: response,
  usage: { promptTokens, completionTokens, totalTokens },
  metadata: { diff_score, worktreeRole },
});
```

**Métricas rastreadas no Langfuse:**
- Custo real por modelo por ciclo (via usage tokens)
- Latência por fase OODA (planning/generation/validation)
- diff_score como custom score
- Prompt versioning automático (Langfuse deduplica por hash)
- Dataset de gerações para fine-tuning futuro

### 5b. Prometheus — Métricas de Sistema

Métricas expostas via endpoint `/metrics` no processo main do Electron:

```
onebrain_llm_cost_usd_total{model, role, workspace}
onebrain_diff_score_histogram{dimension, model}
onebrain_worktree_duration_seconds{role, status}
onebrain_model_errors_total{model, error_type}
onebrain_rate_limit_hits_total{model}
onebrain_tokens_total{model, token_type}
onebrain_budget_utilization{period}          ← % do budget usado (cycle/daily)
onebrain_cycle_duration_seconds{status}      ← duração total de ciclo OODA
```

### 5c. OpenTelemetry — Distributed Tracing

OTel propaga contexto entre fases do OODA loop:

```typescript
// Trace por ciclo completo
const tracer = otel.trace.getTracer("onebrain");

const cycleSpan = tracer.startSpan("ooda.cycle", { attributes: { cycleId } });

// Sub-spans por fase
const planSpan = tracer.startSpan("ooda.planning", { parent: cycleSpan });
// ... Claude gera spec ...
planSpan.end();

const genSpan = tracer.startSpan("ooda.generation", { parent: cycleSpan });
// ... GPT-4o gera código ...
genSpan.end();

const valSpan = tracer.startSpan("ooda.validation", { parent: cycleSpan });
// ... Codex valida ...
valSpan.setAttribute("diff_score", score.overall);
valSpan.end();

cycleSpan.end();
```

OTel Collector (no docker-compose) recebe spans e exporta para Prometheus (métricas) + Langfuse (traces).

### 5d. Grafana + Alertmanager

**Grafana:** Dashboard pré-configurado via `provisioning/` no docker-compose:
- Painel: custo diário por modelo (bar chart)
- Painel: diff_score médio por feature implementada (line chart)
- Painel: taxa de sucesso por modelo (gauge)
- Painel: worktrees ativos agora (stat)

**Alertmanager** — regras críticas:
```yaml
- alert: DailyBudgetWarning
  expr: onebrain_budget_utilization{period="daily"} > 0.80
  for: 1m
  annotations:
    summary: "80% do budget diário atingido"

- alert: DiffScoreDegrading
  expr: avg_over_time(onebrain_diff_score_histogram[1h]) < 0.75
  for: 5m
  annotations:
    summary: "Qualidade de geração abaixo do threshold"

- alert: ModelCircuitOpen
  expr: onebrain_model_errors_total > 3
  for: 1m
  annotations:
    summary: "Circuit breaker aberto para {{ $labels.model }}"
```

---

## 6. Rate Limiting + Circuit Breaker + Fallback Chain

```typescript
// src/ipc/utils/model_circuit_breaker.ts

type CircuitState = "closed" | "open" | "half-open";

// Fallback chains por papel
const FALLBACK_CHAINS = {
  orchestrator: ["claude-sonnet-4-6", "claude-haiku-4-5", "gpt-4o"],
  generation:   ["gpt-4o", "gpt-4o-mini", "claude-sonnet-4-6"],
  validation:   ["codex-cli", "typescript-compiler+jest"],  // fallback determinístico
};

// Circuit breaker: 3 falhas em 60s → open por 5min
const CIRCUIT_CONFIG = {
  failureThreshold: 3,
  windowMs: 60_000,
  openDurationMs: 300_000,
  halfOpenMaxRequests: 1,
};

// Rate limits
const RATE_LIMITS = {
  "claude-sonnet-4-6": { rpm: 50, tpm: 200_000 },
  "gpt-4o":            { rpm: 500, tpm: 800_000 },
  "gpt-4o-mini":       { rpm: 500, tpm: 2_000_000 },
};
```

**Estado dos circuit breakers no Redis:**
```
ace:circuit:<model>:state    → "closed" | "open" | "half-open"
ace:circuit:<model>:failures → contador (TTL 60s)
ace:circuit:<model>:opened_at → timestamp
```

---

## 7. PII Redaction

**Problema:** Código com secrets, tokens e credentials enviado aos LLMs externos.

**Decisão:** Filtro antes de qualquer prompt montado para Claude ou GPT-4o.

```typescript
// src/ipc/utils/pii_filter.ts

const PII_PATTERNS = [
  /sk-[a-zA-Z0-9]{20,}/g,           // OpenAI API keys
  /AKIA[A-Z0-9]{16}/g,               // AWS Access Keys
  /ghp_[a-zA-Z0-9]{36}/g,            // GitHub tokens
  /(?:password|secret|token|key)\s*[:=]\s*["']?[^\s"']{8,}/gi,
  /\b\d{4}[- ]?\d{4}[- ]?\d{4}[- ]?\d{4}\b/g, // Credit cards
];

export function redactPII(text: string): string {
  return PII_PATTERNS.reduce(
    (acc, pattern) => acc.replace(pattern, "[REDACTED]"),
    text,
  );
}

// Aplicar em buildSystemPrompt() e em todo file content antes de enviar ao LLM
```

**Arquivos nunca enviados ao LLM:**
- `.env`, `.env.*`
- `*.pem`, `*.key`, `*.p12`, `*.pfx`
- `*credentials*`, `*secrets*`
- `.claude/`, `.anthropic/`
- Arquivos listados no `.gitignore` do workspace

---

## 8. Modo Offline / Degradado

**Problema:** Electron sem internet = OODA loop não funciona.

**Decisão:** Detecção de conectividade no startup. Fallback para modo básico.

```
Online + todos modelos acessíveis:  → modo completo (OODA + multi-model)
Online + Claude offline:            → GPT-4o assume orchestration temporariamente
Online + GPT-4o offline:            → Claude assume generation (custo maior, aceito)
Completamente offline:              → modo básico (Ollama local se configurado)
Ollama não configurado + offline:   → read-only mode (sem geração, só visualização)
```

**Detecção via health check no startup:**
```typescript
// src/ipc/utils/connectivity_check.ts
export async function checkModelAvailability(): Promise<ModelAvailability> {
  const [claude, openai, qdrant, redis] = await Promise.allSettled([
    fetch("https://api.anthropic.com/health", { signal: AbortSignal.timeout(3000) }),
    fetch("https://api.openai.com/v1/models", { ... }),
    fetch("http://localhost:6333/healthz"),
    redisClient.ping(),
  ]);
  // retorna mapa de disponibilidade
}
```

---

## 9. Prompt Versioning

Langfuse registra automaticamente versões de prompts via hash. Adicionalmente:

```
.agents/prompts/
├── orchestrator-v1.md      ← prompt Claude para planning
├── generation-v1.md        ← prompt GPT-4o para geração
└── validation-v1.md        ← prompt Codex para validação
```

Cada arquivo tem frontmatter:
```yaml
---
version: 1
model: claude-sonnet-4-6
role: orchestrator
langfuse_name: onebrain-orchestrator
created: 2026-04-01
---
```

Mudança de prompt = novo arquivo versionado + Langfuse detecta via hash.

---

## 10. Startup Cleanup — Worktrees Órfãos

**Problema:** Electron fechado durante ciclo ativo → worktrees em `.git/worktrees/` + Redis keys inconsistentes.

**Decisão:** Rotina no startup do app (antes de qualquer ciclo novo).

```typescript
// src/pro/main/ipc/handlers/local_agent/worktree_manager.ts

export async function cleanupOrphanedWorktrees(
  repoPath: string,
  redis: RedisClient,
): Promise<void> {
  const active = await redis.smembers("ace:worktree:active");
  for (const cycleId of active) {
    const lastSeen = await redis.get(`ace:worktree:${cycleId}:last_seen`);
    const age = Date.now() - Number(lastSeen ?? 0);
    if (age > 3_600_000) { // > 1h sem atualização = órfão
      await removeWorktree(repoPath, cycleId);
      await redis.srem("ace:worktree:active", cycleId);
      log.warn(`Cleaned up orphaned worktree: ${cycleId}`);
    }
  }
}

// Chamado em: app.on("ready") antes de registrar handlers IPC
```

---

## 11. Quality Analysis por Modelo

Com Langfuse + Prometheus, métricas de qualidade por modelo ao longo do tempo:

```
Claude efficiency:   avg(diff_score) / avg(cost_usd) por semana
GPT-4o precision:    avg(docSync_score) por semana → detecta drift
Codex reliability:   pass_rate_first_attempt por semana
Model comparison:    mesmo spec → qual modelo gera maior diff_score?
Cost efficiency:     diff_score / cost_per_cycle → ROI por modelo
```

Dashboard Grafana: **"Model Quality Over Time"** — linha temporal com diff_score médio por modelo. Quando uma linha desce → prompt ou modelo degradou.

---

## Arquivos Afetados

| Arquivo | Ação |
|---------|------|
| `src/ipc/utils/secrets_manager.ts` | Criar |
| `src/ipc/utils/budget_guard.ts` | Criar |
| `src/ipc/utils/model_circuit_breaker.ts` | Criar |
| `src/ipc/utils/pii_filter.ts` | Criar |
| `src/ipc/utils/connectivity_check.ts` | Criar |
| `src/ipc/utils/langfuse_client.ts` | Criar |
| `scripts/init-qdrant.ts` | Criar |
| `.agents/mcp/mcp-config.json` | Criar |
| `.agents/prompts/orchestrator-v1.md` | Criar |
| `.agents/prompts/generation-v1.md` | Criar |
| `.agents/prompts/validation-v1.md` | Criar |
| `docs/schemas/qdrant-collections.yaml` | Criar |
| `docker-compose.light.yml` | Atualizar (+Prometheus+Grafana+OTel+Alertmanager) |
| `src/pro/main/ipc/handlers/local_agent/worktree_manager.ts` | Modificar (+cleanup) |
| `src/lib/schemas.ts` | Modificar (+langfusePublicKey, +budgetConfig) |

---

## Critérios de Aceitação

- [ ] API keys nunca em disco — somente via keytar
- [ ] Budget check antes de toda chamada LLM — falha explícita se excedido
- [ ] Qdrant collections criadas com schema correto no primeiro startup
- [ ] MCP config descoberto automaticamente pelo Dyad
- [ ] Circuit breaker abre após 3 falhas — fallback ativado automaticamente
- [ ] PII redaction em todo conteúdo de arquivo antes de enviar ao LLM
- [ ] Startup cleanup remove worktrees > 1h sem atualização
- [ ] Langfuse registra custo e diff_score de todo ciclo
- [ ] Alerta Prometheus quando budget > 80% ou diff_score < 0.75
- [ ] Modo offline degradado sem crash — usuário informado do estado

---

## Referências

- [ADR-005](ADR-005-git-worktree-pipeline.md) — worktree lifecycle + Redis state
- [ADR-006](ADR-006-multimodel-orchestration.md) — rate limits por modelo
- ACE gaps: I1 (Alertmanager), S2 (PII), A4 (simulation mode)
- Antigravity docs: `17-telemetry.md` (PII redaction), `16-auth-account.md` (secrets)

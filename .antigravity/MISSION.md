# MISSÃO ANTIGRAVITY — Sprint 7 Task 3.3

## TAREFA ATUAL: 3.3 — Tab Infrastructure (conteúdo)

A seção "Infrastructure" no settings.tsx precisa de conteúdo real.

### Cards a criar dentro da seção Infrastructure:

1. **Cloudflare Card** — Status tunnel, DNS records, Account ID (badge Online/Offline)
2. **VPS Status Card** — vs1 health + vs2 health, containers count, load average
3. **Datastores Card** — Qdrant (collections count), Redis (keys), MongoDB (databases) com status badges
4. **Storage Card** — S3/R2 provider selector, bucket name, endpoint (placeholder config)

### Design: mesmo pattern dos ACE Control cards
- Card: `bg-card/50 border border-border rounded-xl p-6 shadow-sm hover:shadow-md`
- Status badge: verde=Online, vermelho=Offline
- Grid layout: 2 colunas quando possível
- Dados mock por agora

### REGRAS:
- NÃO alterar outras seções
- Manter 6 sidebar items
- TypeCheck deve passar

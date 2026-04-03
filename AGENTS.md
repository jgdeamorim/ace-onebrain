# OneBrain — Agent Guide

> **ATENÇÃO:** Este projeto foi migrado de Electron para **Tauri 2.10**.
> Ignore qualquer referência a Electron, `electron-forge`, IPC via `ipcRenderer/ipcMain`, ou `DyadError` — essas APIs não existem mais.

## Stack atual

- **Runtime:** Tauri 2.10 (Rust + WebKit2GTK)
- **Frontend:** React 19 + TanStack Router + Tailwind 4
- **IPC:** `@tauri-apps/api` (invoke/listen) — não Electron
- **Backend:** Rust em `src-tauri/src/` (commands.rs, ace_client.rs, lib.rs)
- **Repo:** `jgdeamorim/ace-onebrain`, branch `main`

---

## ANTES de qualquer mudança — leia

```bash
cat .antigravity/onebrain-state.json   # estado atual do projeto
cat .agents/rules/onebrain.md          # regras e autorização
```

---

## Desenvolvimento

```bash
# Hot reload (USE ESTE para qualquer mudança de frontend)
cd "/mnt/dados2/CODE-OSS/ACE-BRAIN PANEL/OneBrain"
npx tauri dev

# Build produção (só quando necessário)
npx tauri build

# Checar Rust antes de modificar qualquer arquivo .rs
cd src-tauri && cargo check
```

---

## IPC — Como funciona (Tauri, não Electron)

```typescript
// Frontend chama Rust via invoke (não ipcRenderer)
import { invoke } from "@tauri-apps/api/core";
const result = await invoke("command_name", { input: data });

// Stubs para comandos não implementados: src/ipc/contracts/core.ts
// safeInvoke() faz fallback para stub se comando não existir no Rust
```

**Arquivos IPC:**
| Arquivo | Função |
|---------|--------|
| `src/ipc/contracts/core.ts` | safeInvoke + STUB_RESPONSES |
| `src/ipc/types/system.ts` | schemas Zod dos contratos |
| `src-tauri/src/commands.rs` | implementação Rust dos 15 comandos |

---

## Window Controls

```typescript
// CORRETO — usar API nativa Tauri
import { getCurrentWindow } from "@tauri-apps/api/window";
getCurrentWindow().minimize();
getCurrentWindow().toggleMaximize();
getCurrentWindow().close();

// ERRADO — não existe mais
ipc.system.minimizeWindow(); // ❌ stub sem efeito
```

---

## Capabilities (ACL)

Permissões em `src-tauri/capabilities/default.json`.
Adicionar nova permissão = rebuild necessário (`npx tauri build`).

---

## Debug Bridge (porta 14200)

```bash
# Lançar com bridge ativa
ONEBRAIN_DEBUG=1 "./src-tauri/target/release/onebrain" &
TOKEN=$(cat /tmp/ob-bridge-token)

# Endpoints
curl -s -H "Authorization: Bearer $TOKEN" http://127.0.0.1:14200/health
curl -s -H "Authorization: Bearer $TOKEN" http://127.0.0.1:14200/console
curl -s -H "Authorization: Bearer $TOKEN" http://127.0.0.1:14200/info
curl -s -X POST http://127.0.0.1:14200/eval \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"code": "window.__ob_stub_count"}'
```

---

## Git — Regras absolutas

```bash
# NUNCA
git add -A   # ❌ proibido

# SEMPRE — arquivos explícitos
git add src/app/TitleBar.tsx src/ipc/contracts/core.ts
git commit -m "fix(component): description"
```

---

## Backup antes de mudanças destrutivas

```bash
git stash push -m "backup-$(date +%Y%m%d-%H%M%S)"
# Restaurar se der errado:
git stash pop
```

---

## Dados locais (containers Docker)

| Store | Porta | MCP Server |
|-------|-------|-----------|
| Qdrant | 6333 | `onebrain-qdrant` — `onebrain_code_entities`, `onebrain_commits` |
| Redis | 6380 | `ace-redis` — instance: `onebrain` |
| MongoDB | 27018 | `ace-mongodb` — db: `onebrain` |

---

## Verificações antes de commit

```bash
cd src-tauri && cargo check          # erros Rust
cd .. && npx tsc --noEmit            # erros TypeScript
```

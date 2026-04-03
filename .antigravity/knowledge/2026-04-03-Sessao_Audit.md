---
title: OneBrain Strategic Realignment 2026-04-03
tags: [architecture, oauth, ooda, tauri, security]
summary: Audit session identifying binary obsolescence and proposing OODA/OAuth architectures.
---

# Snapshot de Auditoria e Evolução — 2026-04-03

## 1. Gaps Identificados e Sanados
- **Language Lock**: Fixado via injeção de `pt-BR` como padrão nativo no `i18n` e `IPC Stubs`.
- **Conectividade**: Redirecionamento do gateway suspenso para o Túnel Cloudflare (`https://ace.progesta.com.br`).
- **Persistência**: Nova tabela `user_settings` no SQLite local.

## 2. Nova Arquitetura de Cognição (OODA)
- **Observe**: Sensores Rust monitoram logs/métricas.
- **Orient**: Memória L1/L2/L3 contextualiza os eventos.
- **Decide**: Propostas de Blueprint SoC.
- **Act**: Execução ativa com aprovação do fundador.

## 3. Claude OAuth Nativo
- **Deep Link**: `onebrain://auth/callback`.
- **Segurança**: Persistent tokens via Keychain nativo (Stronghold).

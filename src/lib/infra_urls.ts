/**
 * infra_urls.ts — Central infra connection constants (local-first)
 *
 * Lê URLs de variáveis de ambiente (para override em testes/staging)
 * com defaults apontando para os containers locais gerenciados pelo Electron.
 *
 * Override via .env:
 *   ONEBRAIN_QDRANT_URL=http://127.0.0.1:6333
 *   ONEBRAIN_REDIS_URL=redis://127.0.0.1:6380
 *   ONEBRAIN_MONGO_URL=mongodb://127.0.0.1:27018/onebrain
 */

export const INFRA = {
  qdrant: {
    base: process.env.ONEBRAIN_QDRANT_URL ?? "http://127.0.0.1:6333",
  },
  redis: {
    url: process.env.ONEBRAIN_REDIS_URL ?? "redis://127.0.0.1:6380",
  },
  mongo: {
    url:
      process.env.ONEBRAIN_MONGO_URL ?? "mongodb://127.0.0.1:27018/onebrain",
  },
} as const;

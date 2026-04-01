/**
 * infra_manager.ts — InfraManager singleton
 *
 * Gerencia conexões locais (padrão) e remotas (ACE / outros projetos).
 * A conexão local é sempre disponível; conexões remotas são opt-in via sync explícito.
 *
 * Princípio: local-first. getActiveConfig() retorna local por padrão.
 * Remoto só é retornado se syncEnabled=true E isActiveSync=true.
 */

import { INFRA } from "@/lib/infra_urls";

export type InfraService = "qdrant" | "redis" | "mongo";

export interface RemoteConnection {
  name: string;
  qdrantUrl?: string;
  redisUrl?: string;
  mongoUrl?: string;
  syncEnabled: boolean;
  isActiveSync?: boolean;
  lastSync?: Date;
}

export interface LocalConfig {
  qdrantUrl: string;
  redisUrl: string;
  mongoUrl: string;
}

class InfraManager {
  private static _instance: InfraManager | null = null;

  readonly localConfig: LocalConfig = {
    qdrantUrl: INFRA.qdrant.base,
    redisUrl: INFRA.redis.url,
    mongoUrl: INFRA.mongo.url,
  };

  private _remoteConnections: RemoteConnection[] = [];

  private constructor() {}

  static getInstance(): InfraManager {
    if (!InfraManager._instance) {
      InfraManager._instance = new InfraManager();
    }
    return InfraManager._instance;
  }

  get remoteConnections(): RemoteConnection[] {
    return [...this._remoteConnections];
  }

  /**
   * Adiciona uma conexão remota (ACE ou outro projeto).
   * Se já existe uma conexão com o mesmo nome, substitui.
   */
  addRemoteConnection(conn: RemoteConnection): void {
    const idx = this._remoteConnections.findIndex((c) => c.name === conn.name);
    if (idx >= 0) {
      this._remoteConnections[idx] = conn;
    } else {
      this._remoteConnections.push(conn);
    }
  }

  /**
   * Remove uma conexão remota pelo nome.
   */
  removeRemoteConnection(name: string): void {
    this._remoteConnections = this._remoteConnections.filter(
      (c) => c.name !== name,
    );
  }

  /**
   * Retorna a URL ativa para o serviço solicitado.
   *
   * Prioridade:
   *   1. Remota — se syncEnabled=true E isActiveSync=true
   *   2. Local — padrão (sempre disponível)
   *
   * Se múltiplas conexões remotas ativas existirem para o serviço,
   * retorna a primeira encontrada.
   */
  getActiveConfig(service: InfraService): string {
    for (const conn of this._remoteConnections) {
      if (!conn.syncEnabled || !conn.isActiveSync) continue;

      if (service === "qdrant" && conn.qdrantUrl) return conn.qdrantUrl;
      if (service === "redis" && conn.redisUrl) return conn.redisUrl;
      if (service === "mongo" && conn.mongoUrl) return conn.mongoUrl;
    }

    // Fallback: local
    switch (service) {
      case "qdrant":
        return this.localConfig.qdrantUrl;
      case "redis":
        return this.localConfig.redisUrl;
      case "mongo":
        return this.localConfig.mongoUrl;
    }
  }
}

/** Singleton exportado — use este em todos os lugares que precisam de URLs de infra. */
export const infraManager = InfraManager.getInstance();

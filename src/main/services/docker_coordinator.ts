/**
 * docker_coordinator.ts — Gerencia o ciclo de vida dos containers locais do OneBrain.
 *
 * Princípios (M47 advisory conf=0.92):
 *   - Hot-start: NÃO para containers no shutdown → sessões subsequentes sobem rápido.
 *   - Exponential backoff: containers sobem após o Electron; aguarda com paciência.
 *   - execFile (não exec): evita shell injection.
 *   - Detecta permissão docker e avisa sem bloquear o app.
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import * as path from "node:path";
import log from "electron-log";

const execFileAsync = promisify(execFile);
const logger = log.scope("docker_coordinator");

/** Máximo tempo total de espera pelos healthchecks (ms). */
const MAX_WAIT_MS = 30_000;

/** Intervalo inicial de backoff (ms). */
const INITIAL_BACKOFF_MS = 500;

export interface ContainerStatus {
  qdrant: boolean;
  redis: boolean;
  mongo: boolean;
}

export interface DockerPermissionResult {
  ok: boolean;
  fix?: string;
}

export class DockerCoordinator {
  private readonly composeFile: string;

  constructor(appPath: string) {
    this.composeFile = path.join(appPath, "docker-compose.local.yml");
  }

  /**
   * Verifica se o usuário tem permissão para usar o Docker.
   * Retorna { ok: false, fix: "..." } se detectar permission denied.
   * Não lança exceção — sempre retorna um resultado.
   */
  async checkDockerPermission(): Promise<DockerPermissionResult> {
    try {
      await execFileAsync("docker", ["info"], { timeout: 5_000 });
      return { ok: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);

      if (
        msg.includes("permission denied") ||
        msg.includes("Got permission denied")
      ) {
        return {
          ok: false,
          fix: "Adicione seu usuário ao grupo docker: sudo usermod -aG docker $USER && newgrp docker",
        };
      }

      if (msg.includes("Cannot connect") || msg.includes("not found")) {
        return {
          ok: false,
          fix: "Docker não encontrado. Instale o Docker Engine: https://docs.docker.com/engine/install/",
        };
      }

      logger.warn("docker info retornou erro inesperado:", msg);
      return {
        ok: false,
        fix: `Erro ao verificar Docker: ${msg}`,
      };
    }
  }

  /**
   * Garante que os 3 containers locais estejam rodando.
   * Usa exponential backoff para aguardar os healthchecks (máx 30s).
   *
   * Fire-and-forget seguro: não bloqueia a janela principal do Electron.
   */
  async ensureRunning(): Promise<void> {
    logger.info("Iniciando containers locais:", this.composeFile);

    try {
      await execFileAsync(
        "docker",
        [
          "compose",
          "-p",
          "onebrain",
          "-f",
          this.composeFile,
          "up",
          "-d",
          "--remove-orphans",
        ],
        { timeout: 60_000 },
      );
      logger.info("docker compose up concluído");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.error("Falha ao subir containers:", msg);
      throw err;
    }

    await this.waitForHealthy();
  }

  /**
   * Retorna o status de saúde de cada container.
   * Usa `docker inspect` para checar o Health.Status sem precisar curl interno.
   */
  async getStatus(): Promise<ContainerStatus> {
    const check = async (containerName: string): Promise<boolean> => {
      try {
        const { stdout } = await execFileAsync(
          "docker",
          [
            "inspect",
            "--format",
            "{{.State.Health.Status}}",
            containerName,
          ],
          { timeout: 5_000 },
        );
        const status = stdout.trim();
        return status === "healthy";
      } catch {
        return false;
      }
    };

    const [qdrant, redis, mongo] = await Promise.all([
      check("onebrain-qdrant"),
      check("onebrain-redis"),
      check("onebrain-mongodb"),
    ]);

    return { qdrant, redis, mongo };
  }

  /**
   * Aguarda todos os containers ficarem healthy usando exponential backoff.
   * Timeout total: 30s. Não lança se timeout — apenas loga warning.
   */
  private async waitForHealthy(): Promise<void> {
    const deadline = Date.now() + MAX_WAIT_MS;
    let delay = INITIAL_BACKOFF_MS;

    while (Date.now() < deadline) {
      const status = await this.getStatus();
      const allHealthy = status.qdrant && status.redis && status.mongo;

      if (allHealthy) {
        logger.info("Todos os containers locais estão healthy:", status);
        return;
      }

      logger.debug("Aguardando containers...", status, `próxima checagem em ${delay}ms`);
      await sleep(delay);

      // Exponential backoff com cap em 5s
      delay = Math.min(delay * 2, 5_000);
    }

    const finalStatus = await this.getStatus();
    logger.warn(
      "Timeout aguardando containers (30s). Status atual:",
      finalStatus,
    );
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

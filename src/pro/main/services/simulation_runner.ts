import log from "electron-log";
import { 
  getPattern, 
  recordPatternUsage, 
  findPatternsBySkill, 
  isPromoted,
  type SkillPattern 
} from "./pattern_cache";

const logger = log.scope("simulation_runner");

/**
 * SimulationConfig — Parâmetros para execução remota no vs2.
 */
export interface SimulationConfig {
  skillId: string;
  fingerprint: string;
  patternCode: string;
  sandboxId: string;       // "ace-sandbox-1" .. "ace-sandbox-12"
  timeout?: number;        // ms, default 60000
}

/**
 * SimulationResult — Resposta da execução no sandbox.
 */
export interface SimulationResult {
  success: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
  testsGenerated: number;
  testsPassed: number;
}

/**
 * SandboxStatus — Status de saúde de um worker remoto no vs2.
 */
export interface SandboxStatus {
  id: string;
  running: boolean;
  lastUsed: number;
}

/**
 * SimulationRunner — Orquestrador de sandboxes no vs2 via HTTP sobre CF Tunnel.
 * 
 * Segue o padrão do DockerCoordinator para resiliência e observabilidade.
 * Comunica-se com o túnel vsforge-vs2 (ID: 66765078).
 */
export class SimulationRunner {
  private readonly VS2_API_URL = process.env.VS2_API_URL || "https://vs2.progesta.com.br";
  private readonly MAX_SIMULATION_TIMEOUT = 120_000;
  private readonly MAX_CONCURRENT_SIMULATIONS = 3;
  private readonly SANDBOX_STATUS_CACHE_TTL = 30_000;

  private _sandboxStatusCache: SandboxStatus[] | null = null;
  private _lastCacheUpdate = 0;

  /**
   * Executa uma simulação de código em um sandbox isolado no vs2.
   */
  async runSimulation(config: SimulationConfig): Promise<SimulationResult> {
    const timeout = config.timeout || 60_000;
    const controller = new AbortController();
    const id = setTimeout(() => controller.abort(), Math.min(timeout, this.MAX_SIMULATION_TIMEOUT));

    logger.info(`Iniciando simulação [${config.skillId}] no sandbox ${config.sandboxId}`);

    try {
      const response = await fetch(`${this.VS2_API_URL}/sandbox/${config.sandboxId}/execute`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: config.patternCode,
          skillId: config.skillId,
          fingerprint: config.fingerprint,
          timeout,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`vs2 returned status ${response.status}`);
      }

      const result = (await response.json()) as SimulationResult;
      logger.info(`Simulação [${config.skillId}] concluída. Success: ${result.success}`);
      return result;
    } catch (err) {
      const isTimeout = err instanceof Error && err.name === "AbortError";
      const msg = isTimeout ? "vs2 simulation timeout" : (err instanceof Error ? err.message : String(err));
      
      logger.error(`Falha na simulação [${config.skillId}]:`, msg);
      return {
        success: false,
        exitCode: -1,
        stdout: "",
        stderr: msg.includes("unreachable") || msg.includes("fetch") ? "vs2 unreachable" : msg,
        durationMs: 0,
        testsGenerated: 0,
        testsPassed: 0,
      };
    } finally {
      clearTimeout(id);
    }
  }

  /**
   * Ciclo de Evolução: Localiza padrões não-promoted e valida-os no vs2.
   */
  async runSkillEvolutionCycle(skillId: string): Promise<{ evolved: number; failed: number }> {
    logger.info(`Iniciando ciclo de evolução para skill: ${skillId}`);
    
    const fingerprints = await findPatternsBySkill(skillId);
    let evolvedCount = 0;
    let failedCount = 0;

    for (const fingerprint of fingerprints) {
      const pattern = await getPattern(skillId, fingerprint);
      if (!pattern || isPromoted(pattern)) continue;

      // Aloca sandbox (simplificado: usa ace-sandbox-1 para MVP)
      const result = await this.runSimulation({
        skillId,
        fingerprint,
        patternCode: pattern.code,
        sandboxId: "ace-sandbox-1",
      });

      await recordPatternUsage(skillId, fingerprint, result.success);

      if (result.success) {
        evolvedCount++;
      } else {
        failedCount++;
      }
    }

    logger.info(`Ciclo Evolution [${skillId}] finalizado: ${evolvedCount} evoluídos, ${failedCount} falhas.`);
    return { evolved: evolvedCount, failed: failedCount };
  }

  /**
   * Retorna os sandboxes disponíveis no pool do vs2.
   * Implementa cache local de 30s.
   */
  async getAvailableSandboxes(): Promise<SandboxStatus[]> {
    const now = Date.now();
    if (this._sandboxStatusCache && (now - this._lastCacheUpdate) < this.SANDBOX_STATUS_CACHE_TTL) {
      return this._sandboxStatusCache;
    }

    try {
      const response = await fetch(`${this.VS2_API_URL}/sandbox/status`, {
        timeout: 5_000,
      } as any);

      if (!response.ok) return [];

      const status = (await response.json()) as SandboxStatus[];
      this._sandboxStatusCache = status;
      this._lastCacheUpdate = now;
      return status;
    } catch (err) {
      logger.warn("Falha ao consultar status dos sandboxes no vs2:", err);
      return [];
    }
  }
}

// Singleton para uso em todo o backend local do OneBrain.
export const simulationRunner = new SimulationRunner();

/**
 * langfuse_client.ts
 *
 * Langfuse observability client for OneBrain (ADR-007).
 * Implements batched trace ingestion via native fetch (no SDK dependency).
 *
 * M47 constraints enforced:
 *  - promptPreview is truncated to 1024 chars before enqueuing
 *  - PII is filtered from promptPreview and metadata before sending
 *  - Fails silently (NoOp) when not configured
 */

import log from "electron-log";
import {
  filterPii,
  filterPiiFromObject,
} from "@/pro/main/ipc/handlers/local_agent/pii_filter";

const logger = log.scope("langfuse_client");

const PROMPT_PREVIEW_MAX_CHARS = 1024;
const BATCH_SIZE_LIMIT = 20;
const FLUSH_INTERVAL_MS = 10_000;
const FETCH_TIMEOUT_MS = 5_000;

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface LangfuseTrace {
  traceId: string;
  cycleId?: string;
  modelName: string;
  /** "orchestrator" | "generator" | "validator" | "agent" */
  role: string;
  inputTokens?: number;
  outputTokens?: number;
  costUSD?: number;
  durationMs?: number;
  /** diff score from DiffScoreEngine */
  diffScore?: number;
  /** first 1024 chars of prompt (M47 truncation applied before storage) */
  promptPreview?: string;
  metadata?: Record<string, unknown>;
}

export interface LangfuseConfig {
  publicKey: string;
  secretKey: string;
  /** Defaults to https://cloud.langfuse.com */
  baseUrl?: string;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function buildAuthHeader(publicKey: string, secretKey: string): string {
  const credentials = `${publicKey}:${secretKey}`;
  // btoa is available in Node 18+ (global) and in the renderer context.
  return `Basic ${btoa(credentials)}`;
}

// ---------------------------------------------------------------------------
// LangfuseClient
// ---------------------------------------------------------------------------

export class LangfuseClient {
  private config: LangfuseConfig | null = null;
  private queue: LangfuseTrace[] = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------

  configure(config: LangfuseConfig): void {
    this.config = {
      ...config,
      baseUrl: config.baseUrl ?? "https://cloud.langfuse.com",
    };
    logger.info(
      `Langfuse configured → ${this.config.baseUrl} (key: ${config.publicKey.slice(0, 6)}…)`,
    );
  }

  isConfigured(): boolean {
    return this.config !== null;
  }

  /**
   * Enqueues a trace for batched delivery to Langfuse.
   * NoOp if client is not configured.
   */
  recordTrace(trace: LangfuseTrace): void {
    if (!this.isConfigured()) {
      return;
    }

    const filtered = this.filterTrace(trace);
    this.queue.push(filtered);

    if (this.queue.length >= BATCH_SIZE_LIMIT) {
      // Flush immediately — don't await, fire-and-forget.
      void this.flush();
    } else {
      this.startFlushTimer();
    }
  }

  /**
   * Sends all queued traces immediately.
   * Should be called during application shutdown.
   */
  async flush(): Promise<void> {
    this.clearFlushTimer();

    if (this.queue.length === 0) {
      return;
    }

    const batch = this.queue.splice(0, this.queue.length);
    await this.sendBatch(batch);
  }

  // -------------------------------------------------------------------------
  // Private
  // -------------------------------------------------------------------------

  /**
   * Applies PII filtering and M47 truncation to a trace before it is stored
   * in the queue or transmitted.
   */
  private filterTrace(trace: LangfuseTrace): LangfuseTrace {
    let promptPreview = trace.promptPreview;

    if (promptPreview !== undefined) {
      // 1. PII filter — use .filtered string result
      const filtered = filterPii(promptPreview);
      promptPreview = filtered.filtered;
      // 2. M47 truncation (1024 chars hard cap)
      if (promptPreview.length > PROMPT_PREVIEW_MAX_CHARS) {
        promptPreview = promptPreview.slice(0, PROMPT_PREVIEW_MAX_CHARS);
      }
    }

    let metadata = trace.metadata;
    if (metadata !== undefined) {
      metadata = filterPiiFromObject(metadata) as Record<string, unknown>;
    }

    return { ...trace, promptPreview, metadata };
  }

  /**
   * POSTs a batch of traces to the Langfuse ingestion endpoint.
   * Errors are logged as warnings — never thrown.
   */
  private async sendBatch(traces: LangfuseTrace[]): Promise<void> {
    if (!this.config) {
      return;
    }

    const { publicKey, secretKey, baseUrl } = this.config;
    const url = `${baseUrl}/api/public/ingestion`;

    const body = JSON.stringify({
      batch: traces.map((t) => ({
        type: "trace-create" as const,
        body: {
          id: t.traceId,
          name: t.cycleId ?? "onebrain-agent",
          metadata: {
            traceId: t.traceId,
            cycleId: t.cycleId,
            modelName: t.modelName,
            role: t.role,
            inputTokens: t.inputTokens,
            outputTokens: t.outputTokens,
            costUSD: t.costUSD,
            durationMs: t.durationMs,
            diffScore: t.diffScore,
            ...t.metadata,
          },
          // promptPreview goes as `input`; excluded from metadata to avoid duplication
          input: t.promptPreview,
        },
      })),
    });

    try {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: buildAuthHeader(publicKey, secretKey),
          "Content-Type": "application/json",
        },
        body,
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });

      if (!response.ok) {
        logger.warn(
          `Langfuse ingestion returned HTTP ${response.status} for batch of ${traces.length} trace(s)`,
        );
      } else {
        logger.debug(`Langfuse batch of ${traces.length} trace(s) sent OK`);
      }
    } catch (error) {
      logger.warn("Langfuse sendBatch failed (non-fatal):", error);
    }
  }

  private startFlushTimer(): void {
    if (this.flushTimer !== null) {
      // Timer already running — nothing to do.
      return;
    }
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flush();
    }, FLUSH_INTERVAL_MS);
  }

  private clearFlushTimer(): void {
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

export const langfuseClient = new LangfuseClient();

// ---------------------------------------------------------------------------
// Settings initialiser (called at startup)
// ---------------------------------------------------------------------------

/**
 * Initialises the singleton from the application settings object.
 * NoOp if either key is absent, ensuring fail-graceful behaviour.
 */
export function initLangfuseFromSettings(settings: {
  langfusePublicKey?: string;
  langfuseSecretKey?: string;
}): void {
  if (settings.langfusePublicKey && settings.langfuseSecretKey) {
    langfuseClient.configure({
      publicKey: settings.langfusePublicKey,
      secretKey: settings.langfuseSecretKey,
    });
  }
}

/**
 * OAuth Session Health Checker
 *
 * M47 CRITICAL finding (conf=0.91): OAuth session at :3099 can expire mid-day,
 * silently falling back to paid claude-sonnet-4.6 → $3/day just for orchestrator.
 *
 * Fix strategy:
 *   1. Background pinger checks the OAuth bridge every HEALTH_CHECK_INTERVAL_MS.
 *   2. On failure → modelRouter.setOAuthSessionValid(false) → getModelForRoleAndTier
 *      returns gpt-4.1-mini (NOT paid Sonnet) for all OAuth orchestrator slots.
 *   3. On recovery → modelRouter.setOAuthSessionValid(true) → OAuth resumes.
 *
 * The bridge URL defaults to 127.0.0.1:3099 (Tauri runs on host, not Docker).
 * Configurable via CLAUDE_BRIDGE_URL env var.
 * It accepts /health as a health probe — lightweight GET.
 */

import log from "electron-log";
import { modelRouter } from "./model_router";

const logger = log.scope("oauth_session_checker");

const BRIDGE_URL = new URL(process.env.CLAUDE_BRIDGE_URL || "http://127.0.0.1:3099");
const OAUTH_BRIDGE_HOST = BRIDGE_URL.hostname;
const OAUTH_BRIDGE_PORT = parseInt(BRIDGE_URL.port || "3099", 10);
const HEALTH_PROBE_PATH = "/health";
const HEALTH_CHECK_INTERVAL_MS = 5 * 60_000; // 5 minutes
const PROBE_TIMEOUT_MS = 4_000;

let _healthCheckHandle: ReturnType<typeof setTimeout> | null = null;
let _isRunning = false;

/**
 * Probe the OAuth bridge with a lightweight GET request.
 * Returns true if the bridge responds with 2xx, false otherwise.
 */
async function probeOAuthBridge(): Promise<boolean> {
  const url = `http://${OAUTH_BRIDGE_HOST}:${OAUTH_BRIDGE_PORT}${HEALTH_PROBE_PATH}`;

  try {
    const controller = new AbortController();
    const timeoutHandle = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);

    const res = await fetch(url, {
      method: "GET",
      signal: controller.signal,
      headers: { Accept: "application/json" },
    }).finally(() => clearTimeout(timeoutHandle));

    return res.ok;
  } catch {
    // Network error, ECONNREFUSED, timeout — bridge is down
    return false;
  }
}

/**
 * Run one health check cycle: probe → update modelRouter state → schedule next.
 */
async function runCheck(): Promise<void> {
  const wasValid = modelRouter.isOAuthSessionValid();
  const isValid = await probeOAuthBridge();

  if (isValid !== wasValid) {
    modelRouter.setOAuthSessionValid(isValid);
    if (isValid) {
      logger.info(
        `OAuth bridge at ${OAUTH_BRIDGE_HOST}:${OAUTH_BRIDGE_PORT} RECOVERED — ` +
          `orchestrator restored to free OAuth path`,
      );
    } else {
      logger.warn(
        `OAuth bridge at ${OAUTH_BRIDGE_HOST}:${OAUTH_BRIDGE_PORT} UNREACHABLE — ` +
          `orchestrator falling back to gpt-4.1-mini (NOT paid Sonnet)`,
      );
    }
  }

  // Schedule next check (chained setTimeout to avoid overlap)
  if (_isRunning) {
    _healthCheckHandle = setTimeout(() => {
      runCheck().catch((err) =>
        logger.warn("OAuth health check cycle failed:", err),
      );
    }, HEALTH_CHECK_INTERVAL_MS);
  }
}

/**
 * Start the background OAuth session health check loop.
 *
 * Call once at app startup (in local_agent_handler.ts or app.whenReady).
 * Safe to call multiple times — only one loop runs at a time.
 */
export function startOAuthHealthCheck(): void {
  if (_isRunning) return;
  _isRunning = true;

  logger.info(
    `OAuth session health check started — interval ${HEALTH_CHECK_INTERVAL_MS / 60_000}min`,
  );

  // Initial probe with short delay to let the bridge start up
  _healthCheckHandle = setTimeout(() => {
    runCheck().catch((err) =>
      logger.warn("OAuth health check initial probe failed:", err),
    );
  }, 10_000); // 10s initial delay
}

/**
 * Stop the background health check loop (used in tests / teardown).
 */
export function stopOAuthHealthCheck(): void {
  _isRunning = false;
  if (_healthCheckHandle !== null) {
    clearTimeout(_healthCheckHandle);
    _healthCheckHandle = null;
  }
}

/**
 * Force an immediate health check outside the normal interval.
 * Useful for recovery after a transient network blip.
 */
export async function checkOAuthSessionNow(): Promise<boolean> {
  const isValid = await probeOAuthBridge();
  modelRouter.setOAuthSessionValid(isValid);
  return isValid;
}

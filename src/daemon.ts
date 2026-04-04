/**
 * OneBrain Daemon — headless entry point (no Electron, no GUI).
 *
 * Starts the autonomous background engines:
 *   - OAuth health check (pings Claude bridge every 5 min)
 *   - OODA background indexers (commit graph, entity indexer, gap detector)
 *   - Auto-Evolution Loop (gap → plan → implement → validate → merge)
 *
 * Settings are read from ./userData/settings.json (or ONEBRAIN_DATA_DIR env var).
 * API keys can also be injected via env vars:
 *   ONEBRAIN_OPENAI_KEY, ONEBRAIN_ANTHROPIC_KEY, ONEBRAIN_APP_PATH
 *
 * Usage:
 *   node dist/daemon.js
 *   ONEBRAIN_APP_PATH=/path/to/repo node dist/daemon.js
 */

import path from "node:path";
import fs from "node:fs";
import http from "node:http";
import { initializeDatabase } from "./db";
import { readSettings, writeSettings } from "./main/settings";
import log from "electron-log";
import { getRedisClient } from "./pro/main/services/redis_client";

// ── electron-log: configure app name before first use (no Electron available) ──
log.transports.file.setAppName("onebrain-daemon");
log.transports.file.level = "info";
log.transports.console.level = "info";

const logger = log.scope("daemon");

// ── Resolve data dir ──────────────────────────────────────────────────────────

const dataDir = process.env.ONEBRAIN_DATA_DIR ?? path.resolve("./userData");
fs.mkdirSync(dataDir, { recursive: true });

// Override getUserDataPath() to use our dataDir
// getUserDataPath() returns ./userData when not in Electron (NODE_ENV=development)
// We point that to our actual dataDir via symlink if different
const defaultUserData = path.resolve("./userData");
if (dataDir !== defaultUserData && !fs.existsSync(defaultUserData)) {
  try {
    fs.symlinkSync(dataDir, defaultUserData);
  } catch {
    // fallback: just use ./userData as-is
  }
}

// Set NODE_ENV so getUserDataPath() uses ./userData fallback
if (!process.env.NODE_ENV) {
  process.env.NODE_ENV = "development";
}

// ── Inject API keys from env vars (if settings don't have them) ───────────────

function injectEnvApiKeys() {
  try {
    const settings = readSettings();
    let dirty = false;

    if (
      process.env.ONEBRAIN_OPENAI_KEY &&
      !settings.providerSettings?.openai?.apiKey?.value
    ) {
      settings.providerSettings = settings.providerSettings ?? {};
      settings.providerSettings.openai = {
        ...settings.providerSettings.openai,
        apiKey: {
          value: process.env.ONEBRAIN_OPENAI_KEY,
          encryptionType: "plaintext",
        },
      };
      dirty = true;
      logger.info("Injected ONEBRAIN_OPENAI_KEY from env");
    }

    if (
      process.env.ONEBRAIN_ANTHROPIC_KEY &&
      !settings.providerSettings?.anthropic?.apiKey?.value
    ) {
      settings.providerSettings = settings.providerSettings ?? {};
      settings.providerSettings.anthropic = {
        ...settings.providerSettings.anthropic,
        apiKey: {
          value: process.env.ONEBRAIN_ANTHROPIC_KEY,
          encryptionType: "plaintext",
        },
      };
      dirty = true;
      logger.info("Injected ONEBRAIN_ANTHROPIC_KEY from env");
    }

    if (dirty) {
      writeSettings(settings);
    }
  } catch (err) {
    logger.warn("Could not inject env API keys:", err);
  }
}

// ── Health HTTP server ────────────────────────────────────────────────────────

function startHealthServer(port = 9090) {
  const server = http.createServer((req, res) => {
    if (req.url === "/health" || req.url === "/") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          status: "ok",
          uptime: Math.floor(process.uptime()),
          engines: {
            oauthHealthCheck: true,
            commitIndexer: true,
            entityIndexer: true,
            gapDetector: true,
            autoEvolution: !!process.env.ONEBRAIN_AUTO_EVOLUTION,
          },
          dataDir,
          appPath: process.env.ONEBRAIN_APP_PATH ?? "(not set)",
          timestamp: new Date().toISOString(),
        }),
      );
    } else if (req.url === "/stop") {
      res.writeHead(200);
      res.end("Stopping daemon...");
      process.exit(0);
    } else {
      res.writeHead(404);
      res.end();
    }
  });

  server.listen(port, () => {
    logger.info(`Health endpoint: http://localhost:${port}/health`);
  });

  return server;
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  logger.info("OneBrain Daemon starting...");
  logger.info(`Data dir: ${dataDir}`);

  // 1. Initialize DB (creates sqlite.db in dataDir)
  try {
    initializeDatabase();
    logger.info("Database initialized");
  } catch (err) {
    logger.error("Database init failed:", err);
    process.exit(1);
  }

  // 1.1 Initialize Redis
  try {
    await getRedisClient();
    logger.info("Redis client initialized");
  } catch (err) {
    logger.warn("Redis initialization failed (non-fatal):", err);
  }

  // 2. Inject API keys from env vars
  injectEnvApiKeys();

  // 3. Resolve app path (the git repo to operate on)
  const appPath =
    process.env.ONEBRAIN_APP_PATH ?? path.resolve(process.cwd());
  logger.info(`App path: ${appPath}`);

  if (!fs.existsSync(path.join(appPath, ".git"))) {
    logger.warn(
      `ONEBRAIN_APP_PATH "${appPath}" is not a git repo — OODA engines will be limited`,
    );
  }

  // 4. Read settings (used by engine starters)
  const settings = readSettings();

  // 5. Start OAuth health check
  try {
    const { startOAuthHealthCheck } = await import(
      "./pro/main/ipc/handlers/local_agent/oauth_session_checker"
    );
    startOAuthHealthCheck();
    logger.info("OAuth health check started");
  } catch (err) {
    logger.warn("OAuth health check start failed (non-fatal):", err);
  }

  // 6. Start OODA background indexers
  try {
    const {
      startCommitIndexerBackground,
      startEntityIndexerBackground,
      startGapDetectorBackground,
    } = await import("./pro/main/ipc/handlers/local_agent/ooda_engine");

    if (settings.enableCommitGraph !== false) {
      Promise.resolve(startCommitIndexerBackground(appPath, settings)).catch((err: unknown) =>
        logger.warn("CommitIndexer start failed (non-fatal):", err),
      );
      logger.info("Commit indexer started");
    }

    if (settings.enableCodeEntityIndexer !== false) {
      Promise.resolve(startEntityIndexerBackground(appPath, settings)).catch((err: unknown) =>
        logger.warn("EntityIndexer start failed (non-fatal):", err),
      );
      logger.info("Entity indexer started");
    }

    if (settings.enableGapDetector !== false) {
      Promise.resolve(startGapDetectorBackground(appPath)).catch((err: unknown) =>
        logger.warn("GapDetector start failed (non-fatal):", err),
      );
      logger.info("Gap detector started");
    }
  } catch (err) {
    logger.warn("OODA engine start failed (non-fatal):", err);
  }

  // 7. Start Auto-Evolution Loop (opt-in via env or setting)
  const autoEvolutionEnabled =
    process.env.ONEBRAIN_AUTO_EVOLUTION === "true" ||
    settings.enableAutoEvolution === true;

  if (autoEvolutionEnabled) {
    try {
      const { startAutoEvolutionLoop } = await import(
        "./pro/main/ipc/handlers/local_agent/auto_evolution_engine"
      );
      Promise.resolve(startAutoEvolutionLoop(appPath)).catch((err: unknown) =>
        logger.warn("AutoEvolution start failed (non-fatal):", err),
      );
      logger.info("Auto-evolution loop started");
    } catch (err) {
      logger.warn("Auto-evolution start failed (non-fatal):", err);
    }
  } else {
    logger.info(
      "Auto-evolution disabled (set ONEBRAIN_AUTO_EVOLUTION=true to enable)",
    );
  }

  // 8. Health server
  const healthPort = parseInt(process.env.ONEBRAIN_HEALTH_PORT ?? "9090", 10);
  startHealthServer(healthPort);

  logger.info("OneBrain Daemon running. Press Ctrl+C to stop.");

  // Keep process alive
  process.on("SIGTERM", () => {
    logger.info("SIGTERM received — shutting down");
    process.exit(0);
  });

  process.on("SIGINT", () => {
    logger.info("SIGINT received — shutting down");
    process.exit(0);
  });
}

main().catch((err) => {
  logger.error("Daemon fatal error:", err);
  process.exit(1);
});

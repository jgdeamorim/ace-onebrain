/**
 * logger.ts — Real logger for OneBrain (Tauri 2.x)
 *
 * Replaces the electron-log noop stub. Uses @tauri-apps/plugin-log when
 * available (production), falls back to console.* in dev/browser context.
 *
 * Compatible interface with electron-log so Vite alias works transparently:
 *   import log from "electron-log"  →  resolves to this file via vite alias
 *
 * Usage:
 *   import log from "electron-log";
 *   const logger = log.scope("my-module");
 *   logger.info("hello");
 */

// @tauri-apps/plugin-log may not be present in the WebView during unit tests
// or SSR. We import lazily and fall back gracefully.
type LogFn = (...args: unknown[]) => void;

interface ScopedLogger {
  trace: LogFn;
  debug: LogFn;
  info: LogFn;
  warn: LogFn;
  error: LogFn;
}

// Lazy import — resolved at call time, not at module load.
async function getTauriLog(): Promise<typeof import("@tauri-apps/plugin-log") | null> {
  try {
    return await import("@tauri-apps/plugin-log");
  } catch {
    return null;
  }
}

// ─── Synchronous wrappers (fire-and-forget) ───────────────────────────────────
// Tauri log plugin is async; we wrap to keep the electron-log-compatible API.

function makeLogFn(level: "trace" | "debug" | "info" | "warn" | "error", prefix = ""): LogFn {
  return (...args: unknown[]) => {
    const msg = (prefix ? `[${prefix}] ` : "") + args.map(String).join(" ");

    // Fire-and-forget async call; never throws so it can't break callers.
    getTauriLog().then((tauriLog) => {
      if (tauriLog) {
        tauriLog[level](msg).catch(() => {
          // Plugin not yet initialised (app startup) — fall through to console
          consoleLog(level, msg);
        });
      } else {
        consoleLog(level, msg);
      }
    }).catch(() => {
      consoleLog(level, msg);
    });
  };
}

function consoleLog(level: "trace" | "debug" | "info" | "warn" | "error", msg: string): void {
  switch (level) {
    case "error": console.error(msg); break;
    case "warn":  console.warn(msg);  break;
    case "debug":
    case "trace": console.debug(msg); break;
    default:      console.log(msg);   break;
  }
}

// ─── Logger object (electron-log compatible interface) ────────────────────────

function scope(name: string): ScopedLogger {
  return {
    trace: makeLogFn("trace", name),
    debug: makeLogFn("debug", name),
    info:  makeLogFn("info",  name),
    warn:  makeLogFn("warn",  name),
    error: makeLogFn("error", name),
  };
}

const log = Object.assign(makeLogFn("info"), {
  trace:   makeLogFn("trace"),
  debug:   makeLogFn("debug"),
  info:    makeLogFn("info"),
  warn:    makeLogFn("warn"),
  error:   makeLogFn("error"),
  verbose: makeLogFn("debug"), // electron-log compat alias
  silly:   makeLogFn("trace"), // electron-log compat alias
  scope,
  /** Minimal transports shim so code doing log.transports.file.level doesn't throw. */
  transports: {
    file:    { level: "info" as const },
    console: { level: "info" as const },
  },
  initialize: () => {},
});

export default log;

// Named exports for code that does: import { info, warn } from "electron-log"
export const { trace, debug, info, warn, error } = log;

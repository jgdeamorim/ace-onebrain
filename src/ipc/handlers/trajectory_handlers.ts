import { ipcMain } from "electron";
import fs from "node:fs";
import path from "node:path";
import { getBrainAppPath } from "@/paths/paths";
import { db } from "@/db";
import { apps, chats } from "@/db/schema";
import { eq } from "drizzle-orm";
import log from "electron-log";
import type { TrajectoryData } from "@/atoms/trajectoryAtoms";

// ─── Logger ───────────────────────────────────────────────────────────────────

const logger = log.scope("trajectory_handlers");

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Resolves the app's base path for a given chatId.
 * Returns null if the chat or its app cannot be found.
 */
async function resolveAppPathForChat(chatId: number): Promise<string | null> {
  const chat = await db.query.chats.findFirst({
    where: eq(chats.id, chatId),
    columns: { appId: true },
  });
  if (!chat) {
    logger.warn(`trajectory_handlers: chat ${chatId} not found`);
    return null;
  }

  const app = await db.query.apps.findFirst({
    where: eq(apps.id, chat.appId),
    columns: { path: true },
  });
  if (!app) {
    logger.warn(`trajectory_handlers: app for chat ${chatId} not found`);
    return null;
  }

  return getBrainAppPath(app.path);
}

/**
 * Returns the `.brain/trajectories` directory for the given resolved app path.
 */
function trajectoriesDir(resolvedAppPath: string): string {
  return path.join(resolvedAppPath, ".brain", "trajectories");
}

/**
 * Parses a trajectory JSON file. Returns null on any error.
 */
function parseTrajectoryFile(filePath: string): TrajectoryData | null {
  try {
    const raw = fs.readFileSync(filePath, "utf-8");
    return JSON.parse(raw) as TrajectoryData;
  } catch (err) {
    logger.warn(`trajectory_handlers: failed to parse ${filePath}`, err);
    return null;
  }
}

// ─── Handler registration ─────────────────────────────────────────────────────

/**
 * Registers IPC handlers for trajectory read operations.
 *
 * Channels:
 *   - trajectory:list  { chatId }             → TrajectoryData[]
 *   - trajectory:get   { chatId, requestId }  → TrajectoryData | null
 */
export function registerTrajectoryHandlers(): void {
  // ── trajectory:list ──────────────────────────────────────────────────────
  ipcMain.handle(
    "trajectory:list",
    async (_event, { chatId }: { chatId: number }): Promise<TrajectoryData[]> => {
      logger.log(`trajectory:list called for chatId=${chatId}`);

      const appPath = await resolveAppPathForChat(chatId);
      if (!appPath) return [];

      const dir = trajectoriesDir(appPath);
      if (!fs.existsSync(dir)) return [];

      const prefix = `${chatId}-`;
      const files = fs
        .readdirSync(dir)
        .filter(
          (f) => f.startsWith(prefix) && f.endsWith(".trajectory.json"),
        );

      const records = files
        .map((f) => parseTrajectoryFile(path.join(dir, f)))
        .filter((r): r is TrajectoryData => r !== null);

      // Sort descending by createdAt
      records.sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      );

      return records;
    },
  );

  // ── trajectory:get ───────────────────────────────────────────────────────
  ipcMain.handle(
    "trajectory:get",
    async (
      _event,
      { chatId, requestId }: { chatId: number; requestId: string },
    ): Promise<TrajectoryData | null> => {
      logger.log(
        `trajectory:get called for chatId=${chatId} requestId=${requestId}`,
      );

      const appPath = await resolveAppPathForChat(chatId);
      if (!appPath) return null;

      const dir = trajectoriesDir(appPath);
      // File name matches the id built by TrajectoryRecorder: `${chatId}-${requestId.slice(0,8)}`
      const fileName = `${chatId}-${requestId.slice(0, 8)}.trajectory.json`;
      const filePath = path.join(dir, fileName);

      if (!fs.existsSync(filePath)) {
        logger.warn(`trajectory:get: file not found at ${filePath}`);
        return null;
      }

      return parseTrajectoryFile(filePath);
    },
  );

  logger.log("trajectory_handlers: registered trajectory:list + trajectory:get");
}

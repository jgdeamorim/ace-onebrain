/**
 * IPC handlers for Knowledge Items (ADR-003)
 * Provides renderer-accessible operations for listing, searching, and deleting KIs.
 */
import { ipcMain } from "electron";
import { getBrainAppPath } from "@/paths/paths";
import { db } from "@/db";
import { chats } from "@/db/schema";
import { eq } from "drizzle-orm";
import {
  searchKnowledgeItems,
  deleteKnowledgeItem,
  loadKiContent,
  type KnowledgeItemSummary,
} from "@/ipc/utils/knowledge_store";
import log from "electron-log";

const logger = log.scope("knowledge_handlers");

export function registerKnowledgeHandlers() {
  /**
   * List all knowledge items for a given app (by chatId).
   * channel: "knowledge:list"
   * input: { chatId: number }
   * output: KnowledgeItemSummary[]
   */
  ipcMain.handle("knowledge:list", async (_event, { chatId }: { chatId: number }) => {
    try {
      const chat = await db.query.chats.findFirst({
        where: eq(chats.id, chatId),
        with: { app: true },
      });
      if (!chat?.app) return [];
      const appPath = getBrainAppPath(chat.app.path);
      const workspaceId = String(chat.app.id);
      // Return all items matching this workspace (empty query = all)
      return searchKnowledgeItems(appPath, workspaceId, "");
    } catch (err) {
      logger.warn("knowledge:list error:", err);
      return [];
    }
  });

  /**
   * Search knowledge items for a given app.
   * channel: "knowledge:search"
   * input: { chatId: number; query: string }
   * output: KnowledgeItemSummary[]
   */
  ipcMain.handle(
    "knowledge:search",
    async (_event, { chatId, query }: { chatId: number; query: string }) => {
      try {
        const chat = await db.query.chats.findFirst({
          where: eq(chats.id, chatId),
          with: { app: true },
        });
        if (!chat?.app) return [];
        const appPath = getBrainAppPath(chat.app.path);
        return searchKnowledgeItems(appPath, String(chat.app.id), query);
      } catch (err) {
        logger.warn("knowledge:search error:", err);
        return [];
      }
    },
  );

  /**
   * Get full content of a knowledge item.
   * channel: "knowledge:get-content"
   * input: { chatId: number; id: string }
   * output: string | null
   */
  ipcMain.handle(
    "knowledge:get-content",
    async (_event, { chatId, id }: { chatId: number; id: string }) => {
      try {
        const chat = await db.query.chats.findFirst({
          where: eq(chats.id, chatId),
          with: { app: true },
        });
        if (!chat?.app) return null;
        const appPath = getBrainAppPath(chat.app.path);
        return loadKiContent(appPath, id);
      } catch (err) {
        logger.warn("knowledge:get-content error:", err);
        return null;
      }
    },
  );

  /**
   * Delete a knowledge item.
   * channel: "knowledge:delete"
   * input: { chatId: number; id: string }
   * output: { success: boolean }
   */
  ipcMain.handle(
    "knowledge:delete",
    async (_event, { chatId, id }: { chatId: number; id: string }) => {
      try {
        const chat = await db.query.chats.findFirst({
          where: eq(chats.id, chatId),
          with: { app: true },
        });
        if (!chat?.app) return { success: false };
        const appPath = getBrainAppPath(chat.app.path);
        const success = deleteKnowledgeItem(appPath, String(chat.app.id), id);
        return { success };
      } catch (err) {
        logger.warn("knowledge:delete error:", err);
        return { success: false };
      }
    },
  );
}

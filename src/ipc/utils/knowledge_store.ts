import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import Fuse from "fuse.js";
import log from "electron-log";

const logger = log.scope("knowledge_store");

const KI_MAX_RESULTS = 3;       // M47: top-3 maximum
const KI_PREVIEW_CHARS = 200;   // M47: 200-char preview

// ─── Types ────────────────────────────────────────────────────────────────────

export interface KnowledgeItemSummary {
  id: string;
  workspaceId: string;
  title: string;
  tags: string[];
  preview: string; // first 200 chars of content
  createdAt: string;
  updatedAt: string;
  artifactPath: string; // relative to knowledgeDir
}

export interface KnowledgeItem extends KnowledgeItemSummary {
  content: string;
}

export interface KnowledgeSummaryIndex {
  version: 1;
  items: KnowledgeItemSummary[];
}

// ─── Paths ────────────────────────────────────────────────────────────────────

function knowledgeDir(appPath: string): string {
  return path.join(appPath, ".brain", "knowledge");
}

function summariesPath(appPath: string): string {
  return path.join(knowledgeDir(appPath), "summaries.json");
}

function artifactPath(appPath: string, id: string): string {
  return path.join(knowledgeDir(appPath), id, "artifact.md");
}

// ─── Index helpers ────────────────────────────────────────────────────────────

function loadIndex(appPath: string): KnowledgeSummaryIndex {
  const p = summariesPath(appPath);
  if (!fs.existsSync(p)) return { version: 1, items: [] };
  try {
    return JSON.parse(fs.readFileSync(p, "utf-8")) as KnowledgeSummaryIndex;
  } catch {
    return { version: 1, items: [] };
  }
}

function saveIndex(appPath: string, index: KnowledgeSummaryIndex): void {
  const dir = knowledgeDir(appPath);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(summariesPath(appPath), JSON.stringify(index, null, 2));
}

// ─── mtime validation (M47: Index Drift prevention) ──────────────────────────

function isArtifactFresh(appPath: string, summary: KnowledgeItemSummary): boolean {
  try {
    const fullPath = path.join(knowledgeDir(appPath), summary.artifactPath);
    const stat = fs.statSync(fullPath);
    const artifactMtime = stat.mtimeMs;
    const indexedAt = new Date(summary.updatedAt).getTime();
    // If artifact is newer than index entry by more than 1s, it's stale
    return artifactMtime <= indexedAt + 1000;
  } catch {
    return false; // artifact missing → stale
  }
}

function reindexItem(
  appPath: string,
  summary: KnowledgeItemSummary,
  index: KnowledgeSummaryIndex,
): KnowledgeItemSummary {
  try {
    const fullPath = path.join(knowledgeDir(appPath), summary.artifactPath);
    const content = fs.readFileSync(fullPath, "utf-8");
    const updated: KnowledgeItemSummary = {
      ...summary,
      preview: content.slice(0, KI_PREVIEW_CHARS),
      updatedAt: new Date().toISOString(),
    };
    const idx = index.items.findIndex((i) => i.id === summary.id);
    if (idx >= 0) index.items[idx] = updated;
    saveIndex(appPath, index);
    return updated;
  } catch {
    return summary;
  }
}

// ─── CRUD ─────────────────────────────────────────────────────────────────────

export function createKnowledgeItem(
  appPath: string,
  workspaceId: string,
  title: string,
  content: string,
  tags: string[] = [],
): KnowledgeItem {
  const id = randomUUID();
  const now = new Date().toISOString();
  const relArtifactPath = path.join(id, "artifact.md");
  const fullArtifactPath = artifactPath(appPath, id);

  fs.mkdirSync(path.dirname(fullArtifactPath), { recursive: true });
  fs.writeFileSync(fullArtifactPath, content, "utf-8");

  const summary: KnowledgeItemSummary = {
    id,
    workspaceId,
    title,
    tags,
    preview: content.slice(0, KI_PREVIEW_CHARS),
    createdAt: now,
    updatedAt: now,
    artifactPath: relArtifactPath,
  };

  const index = loadIndex(appPath);
  index.items.push(summary);
  saveIndex(appPath, index);

  logger.info(`KI created: ${id} — "${title}"`);
  return { ...summary, content };
}

export function searchKnowledgeItems(
  appPath: string,
  workspaceId: string,
  query: string,
): KnowledgeItemSummary[] {
  const index = loadIndex(appPath);

  // Filter by workspaceId (M47: isolation mandatory)
  let items = index.items.filter((i) => i.workspaceId === workspaceId);

  // M47: Index Drift prevention — validate mtime for each candidate
  items = items.map((item) => {
    if (!isArtifactFresh(appPath, item)) {
      logger.info(`KI ${item.id} stale — reindexing on-the-fly`);
      return reindexItem(appPath, item, index);
    }
    return item;
  }).filter((item) => {
    // Remove items whose artifact is truly missing (reindex returned same stale summary)
    const fullPath = path.join(knowledgeDir(appPath), item.artifactPath);
    return fs.existsSync(fullPath);
  });

  if (items.length === 0) return [];

  // fuse.js matching — M47: threshold 0.35
  const fuse = new Fuse(items, {
    keys: ["title", "tags", "preview"],
    threshold: 0.35,
    includeScore: true,
  });

  const results = fuse.search(query).map((r) => r.item);
  return results.slice(0, KI_MAX_RESULTS); // M47: top-3 max
}

export function loadKiContent(
  appPath: string,
  id: string,
): string | null {
  try {
    const fullPath = artifactPath(appPath, id);
    return fs.readFileSync(fullPath, "utf-8");
  } catch {
    return null;
  }
}

export function deleteKnowledgeItem(
  appPath: string,
  workspaceId: string,
  id: string,
): boolean {
  const index = loadIndex(appPath);
  const item = index.items.find(
    (i) => i.id === id && i.workspaceId === workspaceId,
  );
  if (!item) return false;

  try {
    const dir = path.join(knowledgeDir(appPath), id);
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // Non-fatal
  }

  index.items = index.items.filter((i) => i.id !== id);
  saveIndex(appPath, index);
  return true;
}

/**
 * Build WORKSPACE_GROUND_TRUTH block (M47: Positional Anchoring for KI Priority).
 * Injected immediately before [USER_INPUT] in the message history.
 */
export function buildKnowledgeContextBlock(
  items: KnowledgeItemSummary[],
  budgetChars: number,
): string {
  if (items.length === 0) return "";

  let block = "<WORKSPACE_GROUND_TRUTH>\n";
  let used = block.length;

  for (const item of items) {
    const entry = `<knowledge_item id="${item.id}" title="${item.title}">\n${item.preview}\n</knowledge_item>\n`;
    if (used + entry.length > budgetChars) break;
    block += entry;
    used += entry.length;
  }

  block += "</WORKSPACE_GROUND_TRUTH>";
  return block;
}

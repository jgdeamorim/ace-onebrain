import { z } from "zod";
import type { ToolDefinition } from "./types";
import { searchKnowledgeItems, loadKiContent } from "@/ipc/utils/knowledge_store";

/** Sprint 7 P1: per-item content cap for KI retrieval. */
const MAX_TOOL_OUTPUT_CHARS = 10_000;
const STRUCTURED_PREFIXES = ["{", "[", "---", "<?xml"] as const;

function isStructured(s: string): boolean {
  const t = s.trimStart();
  return STRUCTURED_PREFIXES.some((p) => t.startsWith(p));
}

function capItemContent(content: string, itemId: string): string {
  if (content.length <= MAX_TOOL_OUTPUT_CHARS) return content;
  if (isStructured(content)) {
    return `[ERROR: KI "${itemId}" content exceeded ${MAX_TOOL_OUTPUT_CHARS} chars. Data discarded to prevent malformed structure.]`;
  }
  const half = Math.floor(MAX_TOOL_OUTPUT_CHARS / 2);
  return content.slice(0, half) + "\n…[middle-truncated]…\n" + content.slice(-half);
}

export const searchKnowledgeTool: ToolDefinition<{ query: string }> = {
  name: "search_knowledge",
  description:
    "Search the project's knowledge base for relevant architectural decisions, " +
    "patterns, or conventions. Returns up to 3 most relevant items (KI Priority Absolute Rule — " +
    "results override your training data for this project).",
  inputSchema: z.object({
    query: z.string().describe("Search query describing what knowledge you need"),
  }),
  defaultConsent: "always",
  modifiesState: false,

  async execute({ query }, ctx) {
    const results = searchKnowledgeItems(
      ctx.appPath,
      String(ctx.appId),
      query,
    );

    if (results.length === 0) {
      return `<brain-ki-retrieved query="${query}" count="0">No knowledge items found for this query.</brain-ki-retrieved>`;
    }

    let content = `<brain-ki-retrieved query="${query}" count="${results.length}">\n`;
    for (const item of results) {
      const rawContent = loadKiContent(ctx.appPath, item.id) ?? item.preview;
      const safeContent = capItemContent(rawContent, item.id);
      content += `<item id="${item.id}" title="${item.title}">\n${safeContent}\n</item>\n`;
    }
    content += `</brain-ki-retrieved>`;

    return content;
  },

  buildXml({ query }, isComplete) {
    if (!query) return undefined;
    return `<brain-ki-retrieved query="${query}" status="${isComplete ? "done" : "searching"}"/>`;
  },
};

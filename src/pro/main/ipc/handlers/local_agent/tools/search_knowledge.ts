import { z } from "zod";
import type { ToolDefinition } from "./types";
import { searchKnowledgeItems, loadKiContent } from "@/ipc/utils/knowledge_store";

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
      return `<dyad-ki-retrieved query="${query}" count="0">No knowledge items found for this query.</dyad-ki-retrieved>`;
    }

    let content = `<dyad-ki-retrieved query="${query}" count="${results.length}">\n`;
    for (const item of results) {
      const fullContent = loadKiContent(ctx.appPath, item.id);
      content += `<item id="${item.id}" title="${item.title}">\n${fullContent ?? item.preview}\n</item>\n`;
    }
    content += `</dyad-ki-retrieved>`;

    return content;
  },

  buildXml({ query }, isComplete) {
    if (!query) return undefined;
    return `<dyad-ki-retrieved query="${query}" status="${isComplete ? "done" : "searching"}"/>`;
  },
};

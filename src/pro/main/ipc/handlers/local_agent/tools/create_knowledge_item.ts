import { z } from "zod";
import type { ToolDefinition } from "./types";
import { createKnowledgeItem } from "@/ipc/utils/knowledge_store";

export const createKnowledgeItemTool: ToolDefinition<{
  title: string;
  content: string;
  tags?: string[];
}> = {
  name: "create_knowledge_item",
  description:
    "Persist a reusable knowledge item about this project — architectural decisions, " +
    "domain-specific patterns, team conventions, or discovered facts. " +
    "Knowledge items override LLM assumptions in future sessions (KI Priority Absolute Rule).",
  inputSchema: z.object({
    title: z.string().describe("Short descriptive title for the knowledge item"),
    content: z.string().describe("Full markdown content of the knowledge item"),
    tags: z
      .array(z.string())
      .optional()
      .describe("Tags for categorization and search"),
  }),
  defaultConsent: "always",
  modifiesState: false,

  async execute({ title, content, tags = [] }, ctx) {
    const item = createKnowledgeItem(
      ctx.appPath,
      String(ctx.appId),
      title,
      content,
      tags,
    );

    return `<brain-ki-created id="${item.id}" title="${title}"/>`;
  },

  buildXml({ title }, isComplete) {
    if (!title) return undefined;
    return `<brain-ki-created title="${title}" status="${isComplete ? "saved" : "saving"}"/>`;
  },
};

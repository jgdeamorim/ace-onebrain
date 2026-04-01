import { z } from "zod";
import type { ToolDefinition } from "./types";
import { loadSkillManifest } from "@/ipc/utils/skills_loader";

/**
 * Sprint 7 P1: tool output cap.
 * Structured data (JSON/YAML/XML) is DISCARDED entirely when over limit —
 * truncating structured data creates malformed fragments the LLM tries to
 * "complete", causing hallucination (M47 finding).
 * Prose content uses middle-truncation instead.
 */
const MAX_TOOL_OUTPUT_CHARS = 10_000;
const STRUCTURED_PREFIXES = ["{", "[", "---", "<?xml"] as const;

function isStructured(s: string): boolean {
  const t = s.trimStart();
  return STRUCTURED_PREFIXES.some((p) => t.startsWith(p));
}

export const loadSkillTool: ToolDefinition<{ skillName: string }> = {
  name: "load_skill",
  description:
    "Load a skill by name to get detailed guidance for a specific domain or pattern. " +
    "Use this when you detect that a contextual skill matches the current task.",
  inputSchema: z.object({
    skillName: z.string().describe("The exact name of the skill to load (from the skills manifest)"),
  }),
  defaultConsent: "always",
  modifiesState: false,

  async execute({ skillName }, ctx) {
    const manifest = loadSkillManifest(ctx.appPath);
    const skill = manifest.skills.find((s) => s.frontmatter.name === skillName);

    if (!skill) {
      return `<brain-skill-loaded name="${skillName}" status="not-found">Skill "${skillName}" not found in manifest.</brain-skill-loaded>`;
    }

    if (skill.content.length > MAX_TOOL_OUTPUT_CHARS) {
      if (isStructured(skill.content)) {
        return `[ERROR: Skill "${skillName}" content exceeded ${MAX_TOOL_OUTPUT_CHARS} chars. Data discarded to prevent malformed structure. Split skill into smaller units.]`;
      }
      // Prose: middle-truncation preserves beginning and end context
      const half = Math.floor(MAX_TOOL_OUTPUT_CHARS / 2);
      const truncated =
        skill.content.slice(0, half) +
        "\n…[middle-truncated]…\n" +
        skill.content.slice(-half);
      return `<brain-skill-loaded name="${skillName}" status="loaded">\n${truncated}\n</brain-skill-loaded>`;
    }

    return `<brain-skill-loaded name="${skillName}" status="loaded">\n${skill.content}\n</brain-skill-loaded>`;
  },

  buildXml({ skillName }, isComplete) {
    if (!skillName) return undefined;
    return `<brain-skill-loaded name="${skillName}" status="${isComplete ? "loaded" : "loading"}"/>`;
  },
};

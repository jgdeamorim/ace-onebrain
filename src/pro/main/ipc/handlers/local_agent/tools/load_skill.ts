import { z } from "zod";
import type { ToolDefinition } from "./types";
import { loadSkillManifest } from "@/ipc/utils/skills_loader";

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
      return `<dyad-skill-loaded name="${skillName}" status="not-found">Skill "${skillName}" not found in manifest.</dyad-skill-loaded>`;
    }

    return `<dyad-skill-loaded name="${skillName}" status="loaded">\n${skill.content}\n</dyad-skill-loaded>`;
  },

  buildXml({ skillName }, isComplete) {
    if (!skillName) return undefined;
    return `<dyad-skill-loaded name="${skillName}" status="${isComplete ? "loaded" : "loading"}"/>`;
  },
};

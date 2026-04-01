import fs from "node:fs";
import path from "node:path";
import Fuse from "fuse.js";
import log from "electron-log";

const logger = log.scope("skills_loader");

// ─── M47: Context Budgeter ────────────────────────────────────────────────────
// Model context window limits (tokens). Used to cap 20% budget for skills+KIs.
const MODEL_CONTEXT_LIMITS: Record<string, number> = {
  "claude-sonnet-4-6": 200000,
  "claude-opus-4-6": 200000,
  "claude-haiku-4-5": 200000,
  "gpt-4o": 128000,
  "gpt-4o-mini": 128000,
  "gpt-4-turbo": 128000,
};
const FALLBACK_CONTEXT_LIMIT = 96000; // Conservative fallback (M47)
const SKILLS_KI_BUDGET_RATIO = 0.20;  // 20% of context window max (M47)
// Rough tokens-per-char ratio for English/code content
const CHARS_PER_TOKEN = 4;

// ─── Types ────────────────────────────────────────────────────────────────────

export interface SkillFrontmatter {
  name: string;
  description: string;
  type: "static" | "contextual" | "manual";
  priority?: number;
  triggers?: string[];
}

export interface SkillEntry {
  frontmatter: SkillFrontmatter;
  content: string; // full stripped markdown content
  filePath: string;
}

export interface SkillManifest {
  skills: SkillEntry[];
  loadedAt: string;
}

// ─── Frontmatter parser (no external dep) ────────────────────────────────────

function parseFrontmatter(raw: string): { fm: Partial<SkillFrontmatter>; content: string } {
  const match = raw.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) return { fm: {}, content: raw };

  const fm: Partial<SkillFrontmatter> = {};
  for (const line of match[1].split("\n")) {
    const [key, ...rest] = line.split(":");
    const value = rest.join(":").trim().replace(/^["']|["']$/g, "");
    if (key === "name") fm.name = value;
    else if (key === "description") fm.description = value;
    else if (key === "type") fm.type = value as SkillFrontmatter["type"];
    else if (key === "priority") fm.priority = parseInt(value, 10);
    else if (key === "triggers") {
      fm.triggers = value
        .replace(/^\[|\]$/g, "")
        .split(",")
        .map((s) => s.trim());
    }
  }

  // Strip excess whitespace (M47: reduce token waste)
  const content = match[2]
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^[ \t]+/gm, "")
    .trim();

  return { fm, content };
}

// ─── loadSkillManifest ────────────────────────────────────────────────────────

export function loadSkillManifest(appPath: string): SkillManifest {
  const skillsDir = path.join(appPath, ".agents", "skills");
  const skills: SkillEntry[] = [];

  if (!fs.existsSync(skillsDir)) {
    return { skills: [], loadedAt: new Date().toISOString() };
  }

  const walkDir = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walkDir(fullPath);
      } else if (entry.name.endsWith(".md")) {
        try {
          const raw = fs.readFileSync(fullPath, "utf-8");
          const { fm, content } = parseFrontmatter(raw);
          if (!fm.name || !fm.description || !fm.type) {
            logger.warn(`Skipping skill with missing frontmatter: ${fullPath}`);
            continue;
          }
          skills.push({
            frontmatter: fm as SkillFrontmatter,
            content,
            filePath: fullPath,
          });
        } catch (err) {
          logger.warn(`Failed to load skill at ${fullPath}:`, err);
        }
      }
    }
  };

  walkDir(skillsDir);

  // Sort by priority descending
  skills.sort((a, b) => (b.frontmatter.priority ?? 5) - (a.frontmatter.priority ?? 5));

  return { skills, loadedAt: new Date().toISOString() };
}

// ─── getStaticSkills ──────────────────────────────────────────────────────────

export function getStaticSkills(manifest: SkillManifest): SkillEntry[] {
  return manifest.skills.filter((s) => s.frontmatter.type === "static");
}

// ─── matchSkillsForIntent ─────────────────────────────────────────────────────
// M47: threshold 0.35 — sweet spot for technical docs

export function matchSkillsForIntent(
  manifest: SkillManifest,
  prompt: string,
): SkillEntry[] {
  const contextual = manifest.skills.filter(
    (s) => s.frontmatter.type === "contextual",
  );
  if (contextual.length === 0) return [];

  const fuse = new Fuse(contextual, {
    keys: ["frontmatter.description", "frontmatter.name"],
    threshold: 0.35, // M47: sweet spot for technical docs
    includeScore: true,
  });

  return fuse.search(prompt).map((r) => r.item);
}

// ─── Context Budgeter ─────────────────────────────────────────────────────────

export function getContextBudgetChars(modelId: string): number {
  const limit = MODEL_CONTEXT_LIMITS[modelId] ?? FALLBACK_CONTEXT_LIMIT;
  return Math.floor(limit * SKILLS_KI_BUDGET_RATIO * CHARS_PER_TOKEN);
}

/**
 * Build the skills block for injection into the system prompt.
 * Static skills: full content. Contextual skills: name + description only.
 * Truncates to fit within context budget (M47).
 */
export function buildSkillsBlock(
  staticSkills: SkillEntry[],
  matchedSkills: SkillEntry[],
  budgetChars: number,
): string {
  if (staticSkills.length === 0 && matchedSkills.length === 0) return "";

  let block = "<skills>\n";
  let used = block.length;

  for (const skill of staticSkills) {
    const entry = `<skill name="${skill.frontmatter.name}" type="static">\n${skill.content}\n</skill>\n`;
    if (used + entry.length > budgetChars) break;
    block += entry;
    used += entry.length;
  }

  for (const skill of matchedSkills) {
    const entry = `<skill name="${skill.frontmatter.name}" type="contextual">${skill.frontmatter.description}</skill>\n`;
    if (used + entry.length > budgetChars) break;
    block += entry;
    used += entry.length;
  }

  block += "</skills>";
  return block;
}

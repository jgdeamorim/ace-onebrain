import { atom } from "jotai";
import type { SkillEntry, SkillManifest } from "@/ipc/utils/skills_loader";

// ─── Types ────────────────────────────────────────────────────────────────────

/**
 * A single intercepted skill execution, recorded by useSkillInterceptor.
 * Stored locally (localStorage v1); fed to SkillDetail history panel.
 */
export interface SkillInterception {
  skillId: string;
  input: string;
  output: string;
  timestamp: string; // ISO 8601
  costUSD?: number;
  latencyMs?: number;
}

// ─── Atoms ────────────────────────────────────────────────────────────────────

/**
 * Full skill manifest loaded from .agents/skills/ at app startup.
 * null = not yet loaded.
 */
export const skillsManifestAtom = atom<SkillManifest | null>(null);

/**
 * ID (frontmatter.name) of the currently selected skill in the Dashboard.
 * null = no selection.
 */
export const selectedSkillAtom = atom<string | null>(null);

/**
 * True while the manifest is being loaded from disk.
 */
export const skillsLoadingAtom = atom<boolean>(false);

/**
 * Text filter applied in the Skills Dashboard search box.
 */
export const skillsSearchAtom = atom<string>("");

/**
 * Type filter for the category tabs (undefined = "All").
 */
export const skillsTypeFilterAtom = atom<SkillEntry["frontmatter"]["type"] | undefined>(undefined);

/**
 * Derived: skills filtered by current search text and type filter.
 * Used by SkillsDashboardPage to render the grid.
 */
export const filteredSkillsAtom = atom<SkillEntry[]>((get) => {
  const manifest = get(skillsManifestAtom);
  if (!manifest) return [];

  const search = get(skillsSearchAtom).toLowerCase().trim();
  const typeFilter = get(skillsTypeFilterAtom);

  return manifest.skills.filter((skill) => {
    const matchesType = !typeFilter || skill.frontmatter.type === typeFilter;
    if (!matchesType) return false;

    if (!search) return true;

    const name = skill.frontmatter.name.toLowerCase();
    const desc = skill.frontmatter.description.toLowerCase();
    const triggers = (skill.frontmatter.triggers ?? []).join(" ").toLowerCase();

    return name.includes(search) || desc.includes(search) || triggers.includes(search);
  });
});

/**
 * Intercepted skill executions (ring buffer — kept in memory, synced to localStorage).
 * Populated by useSkillInterceptor.
 */
export const skillInterceptionsAtom = atom<SkillInterception[]>([]);

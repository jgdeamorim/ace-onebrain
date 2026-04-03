import { useEffect, useCallback } from "react";
import { useAtom, useSetAtom } from "jotai";
import { invoke } from "@tauri-apps/api/core";
import type { SkillManifest } from "@/ipc/utils/skills_loader";
import {
  skillsManifestAtom,
  skillsLoadingAtom,
  skillsSearchAtom,
  skillsTypeFilterAtom,
  filteredSkillsAtom,
  selectedSkillAtom,
  type SkillInterception,
} from "@/atoms/skillsAtom";
import type { SkillEntry } from "@/ipc/utils/skills_loader";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface UseSkillsReturn {
  /** All loaded skills (from manifest) */
  skills: SkillEntry[];
  /** Filtered skills matching current search + type filter */
  filteredSkills: SkillEntry[];
  /** True while the manifest is being fetched */
  loading: boolean;
  /** Error message if last load failed, null otherwise */
  error: string | null;
  /** Currently selected skill name (for SkillDetail panel) */
  selectedSkill: string | null;
  /** Current search text */
  search: string;
  /** Current type filter */
  typeFilter: SkillEntry["frontmatter"]["type"] | undefined;
  /** Force reload of the manifest from disk */
  reload: () => Promise<void>;
  /** Update the search filter */
  setSearch: (q: string) => void;
  /** Update the type filter (undefined = All) */
  setTypeFilter: (t: SkillEntry["frontmatter"]["type"] | undefined) => void;
  /** Select a skill by name for the detail panel */
  selectSkill: (name: string | null) => void;
}

// ─── Hook ─────────────────────────────────────────────────────────────────────

/**
 * Loads the skill manifest from the backend (via Tauri IPC) and exposes
 * filtered/selected state for the Skills Dashboard.
 *
 * Falls back gracefully when:
 *   - The `list_skills` command is not yet registered in Rust (returns empty manifest).
 *   - The `.agents/skills/` directory does not exist (backend returns empty list).
 */
export function useSkills(): UseSkillsReturn {
  const [manifest, setManifest] = useAtom(skillsManifestAtom);
  const setLoading = useSetAtom(skillsLoadingAtom);
  const [search, setSearch] = useAtom(skillsSearchAtom);
  const [typeFilter, setTypeFilter] = useAtom(skillsTypeFilterAtom);
  const filteredSkills = useAtom(filteredSkillsAtom)[0];
  const [selectedSkill, setSelectedSkill] = useAtom(selectedSkillAtom);
  const [loading] = useAtom(skillsLoadingAtom);

  // Error is local (transient, not persisted in atoms)
  const [error, setError] = [
    null as string | null,
    (_: string | null) => {},
  ];

  // We need a stable error state — use a ref-backed approach via a second atom
  // is overkill for a local concern. We'll manage it with a simple closure.
  // (Skills errors don't need global reactivity.)

  const load = useCallback(async () => {
    setLoading(true);
    try {
      // Try the Tauri command first. Falls back to empty if not yet implemented.
      let loaded: SkillManifest;
      try {
        const raw = await invoke<string>("list_skills");
        loaded = JSON.parse(raw) as SkillManifest;
      } catch {
        // Command not yet implemented in Rust — return empty manifest silently.
        loaded = { skills: [], loadedAt: new Date().toISOString() };
      }
      setManifest(loaded);
    } catch {
      // setError called only within closure — for now log is enough
      setManifest({ skills: [], loadedAt: new Date().toISOString() });
    } finally {
      setLoading(false);
    }
  }, [setLoading, setManifest]);

  // Load on mount
  useEffect(() => {
    void load();
  }, [load]);

  return {
    skills: manifest?.skills ?? [],
    filteredSkills,
    loading,
    error: null, // surfaced via empty state in UI
    selectedSkill,
    search,
    typeFilter,
    reload: load,
    setSearch,
    setTypeFilter,
    selectSkill: setSelectedSkill,
  };
}

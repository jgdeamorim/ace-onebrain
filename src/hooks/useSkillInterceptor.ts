import { useCallback } from "react";
import { useAtom } from "jotai";
import { skillInterceptionsAtom, type SkillInterception } from "@/atoms/skillsAtom";

// ─── Constants ────────────────────────────────────────────────────────────────

const STORAGE_KEY = "ob:skill_intercepts";
const MAX_HISTORY = 100; // ring buffer size

// ─── Persistence helpers ──────────────────────────────────────────────────────

function persistToStorage(entries: SkillInterception[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // localStorage may be unavailable in some contexts — fail silently
  }
}

function loadFromStorage(): SkillInterception[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed as SkillInterception[];
  } catch {
    return [];
  }
}

// ─── Hook ─────────────────────────────────────────────────────────────────────

export interface InterceptArgs {
  skillId: string;
  input: string;
  output: string;
  costUSD?: number;
  latencyMs?: number;
}

export interface UseSkillInterceptorReturn {
  /**
   * Record a skill execution. Appends to the ring buffer (max 100 entries, FIFO).
   * Persists to localStorage immediately.
   */
  intercept: (args: InterceptArgs) => void;
  /** Full interception history (newest last). */
  history: SkillInterception[];
  /** Clear all stored interceptions. */
  clearHistory: () => void;
  /** Interceptions for a specific skill (latest 10). */
  historyFor: (skillId: string) => SkillInterception[];
}

/**
 * Records skill executions locally (localStorage, v1).
 *
 * Usage in agent loop:
 * ```typescript
 * const { intercept } = useSkillInterceptor();
 * intercept({ skillId: "code-review", input: "…", output: "…", latencyMs: 420 });
 * ```
 */
export function useSkillInterceptor(): UseSkillInterceptorReturn {
  const [history, setHistory] = useAtom(skillInterceptionsAtom);

  // Hydrate from localStorage on first render (atom starts empty)
  // We do this lazily rather than in an effect to avoid flicker.
  if (history.length === 0) {
    const stored = loadFromStorage();
    if (stored.length > 0) {
      // Note: calling setState during render is normally forbidden, but this
      // is an initialisation-only path (history.length === 0 after mount).
      // The Jotai atom setter is safe here because it's synchronous.
      setHistory(stored);
    }
  }

  const intercept = useCallback(
    (args: InterceptArgs) => {
      const entry: SkillInterception = {
        skillId: args.skillId,
        input: args.input,
        output: args.output,
        timestamp: new Date().toISOString(),
        costUSD: args.costUSD,
        latencyMs: args.latencyMs,
      };

      setHistory((prev) => {
        const next = [...prev, entry];
        // Ring buffer: keep last MAX_HISTORY entries
        const trimmed = next.length > MAX_HISTORY ? next.slice(next.length - MAX_HISTORY) : next;
        persistToStorage(trimmed);
        return trimmed;
      });
    },
    [setHistory],
  );

  const clearHistory = useCallback(() => {
    setHistory([]);
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      /* ignore */
    }
  }, [setHistory]);

  const historyFor = useCallback(
    (skillId: string) =>
      history.filter((e) => e.skillId === skillId).slice(-10),
    [history],
  );

  return { intercept, history, clearHistory, historyFor };
}

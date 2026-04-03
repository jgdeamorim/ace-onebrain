import { atom } from "jotai";

// ─── Types ────────────────────────────────────────────────────────────────────

/**
 * Inline copy of TrajectoryStep fields from trajectory_recorder.ts
 * (avoid circular import between renderer atoms and main-process handlers)
 */
export interface TrajectoryStep {
  toolName: string;
  /** Truncated to 50KB max — M47 review: prevent IPC jank from large payloads */
  input?: string;
  /** Truncated to 50KB max — M47 review: prevent IPC jank from large payloads */
  output?: string;
  durationMs?: number;
  status: "success" | "error" | "aborted";
  worktreePath?: string;
  cycleId?: string;
  /** "claude" | "gpt-4o" | "gpt-4o-mini" | "codex" | "merged" */
  generatedBy?: string;
}

export interface TrajectoryData {
  chatId: number;
  requestId: string;
  steps: TrajectoryStep[];
  status: "active" | "done" | "aborted" | "error";
  createdAt: string;
}

// ─── Atoms ────────────────────────────────────────────────────────────────────

/**
 * Map of chatId → most-recent TrajectoryData for that chat.
 * Populated via IPC event "trajectory:update" dispatched by the main process.
 */
export const trajectoryByChatIdAtom = atom<Map<number, TrajectoryData>>(
  new Map(),
);

/**
 * Controls visibility of the TrajectoryPanel side-drawer.
 */
export const selectedTrajectoryPanelOpenAtom = atom<boolean>(false);

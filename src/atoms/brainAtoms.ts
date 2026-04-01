import { atom } from "jotai";
import type { BrainState } from "@/pro/main/ipc/handlers/local_agent/brain_state_machine";

export interface BrainStateData {
  state: BrainState;
  chatId: number;
  requestId: string;
  stepIndex: number;
  totalSteps: number;
  currentToolName?: string;
  stepStartedAt?: number;
  cycleStartedAt: number;
}

/**
 * Map of chatId → current BrainStateData for that chat.
 * Updated by the main process via "brain:state:update" IPC event.
 */
export const brainStateByChatIdAtom = atom<Map<number, BrainStateData>>(
  new Map(),
);

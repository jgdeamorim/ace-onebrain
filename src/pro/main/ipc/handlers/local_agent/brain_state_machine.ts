import type { WebContents } from "electron";
import { safeSend } from "@/ipc/utils/safe_sender";

// ─── Types ────────────────────────────────────────────────────────────────────

export type BrainState =
  | "IDLE"
  | "PLANNING"
  | "PLANNER_RESPONSE"
  | "EXECUTION"
  | "CASCADE_STEP_COMPLETED"
  | "DONE";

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

// Valid state transitions
const TRANSITIONS: Record<BrainState, BrainState[]> = {
  IDLE: ["PLANNING"],
  PLANNING: ["PLANNER_RESPONSE", "DONE"],
  PLANNER_RESPONSE: ["EXECUTION", "DONE"],
  EXECUTION: ["CASCADE_STEP_COMPLETED", "DONE"],
  CASCADE_STEP_COMPLETED: ["EXECUTION", "DONE"],
  DONE: ["IDLE"],
};

// Maximum cycle duration: 30 minutes (M47 zombie state fix)
const MAX_CYCLE_MS = 30 * 60 * 1000;

// ─── BrainStateMachine ────────────────────────────────────────────────────────

export class BrainStateMachine {
  private state: BrainState = "IDLE";
  private data: BrainStateData;
  private sender: WebContents;
  private timeoutId: ReturnType<typeof setTimeout> | null = null;

  constructor(sender: WebContents, chatId: number, requestId: string) {
    this.sender = sender;
    this.data = {
      state: "IDLE",
      chatId,
      requestId,
      stepIndex: 0,
      totalSteps: 0,
      cycleStartedAt: Date.now(),
    };

    // Kill switch: abort cycle after 30 minutes
    this.timeoutId = setTimeout(() => {
      this.transitionTo("DONE");
    }, MAX_CYCLE_MS);
  }

  getState(): BrainState {
    return this.state;
  }

  getData(): Readonly<BrainStateData> {
    return this.data;
  }

  transitionTo(
    next: BrainState,
    opts?: { toolName?: string },
  ): boolean {
    const allowed = TRANSITIONS[this.state];
    if (!allowed.includes(next)) {
      return false;
    }

    this.state = next;
    this.data = {
      ...this.data,
      state: next,
      stepIndex:
        next === "CASCADE_STEP_COMPLETED"
          ? this.data.stepIndex + 1
          : this.data.stepIndex,
      totalSteps:
        next === "CASCADE_STEP_COMPLETED"
          ? Math.max(this.data.totalSteps, this.data.stepIndex + 1)
          : this.data.totalSteps,
      currentToolName: opts?.toolName ?? this.data.currentToolName,
      stepStartedAt: next === "EXECUTION" ? Date.now() : this.data.stepStartedAt,
    };

    safeSend(this.sender, "brain:state:update", this.data);
    return true;
  }

  dispose(): void {
    if (this.timeoutId !== null) {
      clearTimeout(this.timeoutId);
      this.timeoutId = null;
    }
    if (this.state !== "DONE") {
      this.state = "DONE";
      this.data = { ...this.data, state: "DONE" };
      safeSend(this.sender, "brain:state:update", this.data);
    }
  }
}

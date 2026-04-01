import { describe, it, expect, vi, beforeEach } from "vitest";
import { BrainStateMachine } from "@/pro/main/ipc/handlers/local_agent/brain_state_machine";

// ─── Mocks ────────────────────────────────────────────────────────────────────

vi.mock("@/ipc/utils/safe_sender", () => ({
  safeSend: vi.fn(),
}));

import { safeSend } from "@/ipc/utils/safe_sender";

function createFakeWebContents() {
  return { id: 1 } as Electron.WebContents;
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("BrainStateMachine", () => {
  let sender: Electron.WebContents;

  beforeEach(() => {
    vi.clearAllMocks();
    sender = createFakeWebContents();
  });

  it("starts in IDLE state", () => {
    const machine = new BrainStateMachine(sender, 1, "req-001");
    expect(machine.getState()).toBe("IDLE");
    machine.dispose();
  });

  it("transitions IDLE → PLANNING successfully", () => {
    const machine = new BrainStateMachine(sender, 1, "req-001");
    const result = machine.transitionTo("PLANNING");
    expect(result).toBe(true);
    expect(machine.getState()).toBe("PLANNING");
    expect(safeSend).toHaveBeenCalledWith(
      sender,
      "brain:state:update",
      expect.objectContaining({ state: "PLANNING" }),
    );
    machine.dispose();
  });

  it("rejects invalid transitions", () => {
    const machine = new BrainStateMachine(sender, 1, "req-001");
    // IDLE cannot go directly to EXECUTION
    const result = machine.transitionTo("EXECUTION");
    expect(result).toBe(false);
    expect(machine.getState()).toBe("IDLE");
    machine.dispose();
  });

  it("tracks step count through CASCADE_STEP_COMPLETED", () => {
    const machine = new BrainStateMachine(sender, 1, "req-001");
    machine.transitionTo("PLANNING");
    machine.transitionTo("PLANNER_RESPONSE");
    machine.transitionTo("EXECUTION");
    machine.transitionTo("CASCADE_STEP_COMPLETED");
    machine.transitionTo("EXECUTION");
    machine.transitionTo("CASCADE_STEP_COMPLETED");
    expect(machine.getData().stepIndex).toBe(2);
    machine.dispose();
  });

  it("records currentToolName during EXECUTION", () => {
    const machine = new BrainStateMachine(sender, 1, "req-001");
    machine.transitionTo("PLANNING");
    machine.transitionTo("PLANNER_RESPONSE");
    machine.transitionTo("EXECUTION", { toolName: "write_file" });
    expect(machine.getData().currentToolName).toBe("write_file");
    machine.dispose();
  });

  it("sends DONE state on dispose() if not already done", () => {
    const machine = new BrainStateMachine(sender, 1, "req-001");
    machine.transitionTo("PLANNING");
    machine.dispose();
    expect(machine.getState()).toBe("DONE");
    expect(safeSend).toHaveBeenLastCalledWith(
      sender,
      "brain:state:update",
      expect.objectContaining({ state: "DONE" }),
    );
  });

  it("does not double-send DONE if already disposed", () => {
    const machine = new BrainStateMachine(sender, 1, "req-001");
    machine.transitionTo("PLANNING");
    machine.transitionTo("PLANNER_RESPONSE");
    machine.transitionTo("DONE");
    const callsBefore = vi.mocked(safeSend).mock.calls.length;
    machine.dispose();
    // dispose() should not send again since already DONE
    expect(vi.mocked(safeSend).mock.calls.length).toBe(callsBefore);
  });

  it("includes chatId and requestId in all state updates", () => {
    const machine = new BrainStateMachine(sender, 42, "req-xyz");
    machine.transitionTo("PLANNING");
    expect(safeSend).toHaveBeenCalledWith(
      sender,
      "brain:state:update",
      expect.objectContaining({ chatId: 42, requestId: "req-xyz" }),
    );
    machine.dispose();
  });
});

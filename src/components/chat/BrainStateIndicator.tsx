import { useAtomValue } from "jotai";
import { useEffect, useState } from "react";
import { brainStateByChatIdAtom, type BrainStateData } from "@/atoms/brainAtoms";

// ─── State label mapping ──────────────────────────────────────────────────────

const STATE_LABELS: Record<string, string> = {
  IDLE: "idle",
  PLANNING: "planning",
  PLANNER_RESPONSE: "reading plan",
  EXECUTION: "executing",
  CASCADE_STEP_COMPLETED: "step done",
  DONE: "done",
};

// ─── BrainStateIndicator ──────────────────────────────────────────────────────

interface BrainStateIndicatorProps {
  chatId: number;
  onCancel?: () => void;
}

/**
 * Displays the current Brain State Machine state for a given chat.
 * Shows: state label, step N/total, active tool name, elapsed time, and a Cancel button.
 */
export function BrainStateIndicator({ chatId, onCancel }: BrainStateIndicatorProps) {
  const brainStateMap = useAtomValue(brainStateByChatIdAtom);
  const data = brainStateMap.get(chatId);

  if (!data || data.state === "IDLE" || data.state === "DONE") {
    return null;
  }

  return (
    <div className="flex items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground">
      <BrainStateDisplay data={data} />
      {onCancel && (
        <button
          onClick={onCancel}
          className="ml-auto rounded px-2 py-0.5 text-xs text-destructive hover:bg-destructive/10 transition-colors"
          aria-label="Cancel agent"
        >
          cancel
        </button>
      )}
    </div>
  );
}

function BrainStateDisplay({ data }: { data: BrainStateData }) {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (data.state === "DONE") return;
    const id = setInterval(() => {
      setElapsed(Date.now() - data.cycleStartedAt);
    }, 500);
    return () => clearInterval(id);
  }, [data.cycleStartedAt, data.state]);

  const label = STATE_LABELS[data.state] ?? data.state.toLowerCase();
  const elapsedSec = Math.floor(elapsed / 1000);

  return (
    <>
      <span className="font-medium text-foreground">{label}</span>
      {data.totalSteps > 0 && (
        <span className="opacity-60">
          step {data.stepIndex}/{data.totalSteps}
        </span>
      )}
      {data.currentToolName && (
        <span className="max-w-[180px] truncate opacity-70">
          {data.currentToolName}
        </span>
      )}
      {elapsedSec > 0 && (
        <span className="opacity-50">{elapsedSec}s</span>
      )}
    </>
  );
}

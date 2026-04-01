import React from "react";
import type { TrajectoryData, TrajectoryStep } from "@/atoms/trajectoryAtoms";

// ─── Types ────────────────────────────────────────────────────────────────────

interface TrajectoryDagViewProps {
  data: TrajectoryData;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Returns Tailwind bg + text classes for the generatedBy badge. */
function modelColors(generatedBy?: string): {
  dot: string;
  badge: string;
} {
  const g = generatedBy?.toLowerCase() ?? "";
  if (g === "claude") {
    return { dot: "bg-purple-500", badge: "bg-purple-500/15 text-purple-400" };
  }
  if (g === "gpt-4o" || g === "gpt-4o-mini") {
    return { dot: "bg-blue-500", badge: "bg-blue-500/15 text-blue-400" };
  }
  if (g === "codex") {
    return { dot: "bg-orange-500", badge: "bg-orange-500/15 text-orange-400" };
  }
  // merged or unknown → green
  return { dot: "bg-green-500", badge: "bg-green-500/15 text-green-400" };
}

/** Status icon character. */
function statusIcon(status: TrajectoryStep["status"]): string {
  switch (status) {
    case "success":
      return "✓";
    case "error":
      return "✗";
    case "aborted":
      return "⏹";
    default:
      return "⏳";
  }
}

/** Status icon Tailwind colour class. */
function statusColor(status: TrajectoryStep["status"]): string {
  switch (status) {
    case "success":
      return "text-green-400";
    case "error":
      return "text-red-400";
    case "aborted":
      return "text-yellow-400";
    default:
      return "text-muted-foreground";
  }
}

// ─── StepCard ────────────────────────────────────────────────────────────────

interface StepCardProps {
  step: TrajectoryStep;
  index: number;
  isLast: boolean;
}

function StepCard({ step, isLast }: StepCardProps) {
  const { dot, badge } = modelColors(step.generatedBy);
  const icon = statusIcon(step.status);
  const iconColor = statusColor(step.status);

  return (
    <div className="flex items-start gap-2">
      {/* Timeline track */}
      <div className="flex flex-col items-center">
        <div className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${dot}`} />
        {!isLast && (
          <div className="mt-1 h-full w-px min-h-[1.5rem] bg-border" />
        )}
      </div>

      {/* Card */}
      <div className="mb-2 flex-1 rounded-md border border-border bg-muted/30 px-3 py-2 text-xs">
        {/* Tool name + status */}
        <div className="flex items-center gap-2">
          <span className="font-medium text-foreground truncate max-w-[160px]">
            {step.toolName}
          </span>
          <span className={`shrink-0 font-mono text-sm ${iconColor}`}>
            {icon}
          </span>
          {step.durationMs !== undefined && step.durationMs > 0 && (
            <span className="ml-auto shrink-0 text-muted-foreground opacity-60">
              {step.durationMs < 1000
                ? `${step.durationMs}ms`
                : `${(step.durationMs / 1000).toFixed(1)}s`}
            </span>
          )}
        </div>

        {/* Badges row */}
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          {step.generatedBy && (
            <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${badge}`}>
              {step.generatedBy}
            </span>
          )}
          {step.cycleId && (
            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
              cycle {step.cycleId}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── TrajectoryDagView ────────────────────────────────────────────────────────

/**
 * Renders a trajectory as a vertical timeline/DAG.
 *
 * Note: dagre-d3-es is intentionally deferred (M47 warning: jank in Electron
 * for >30 nodes + requires custom .d.ts shim). This timeline list is
 * functionally equivalent for v1 and renders without layout overhead.
 */
export function TrajectoryDagView({ data }: TrajectoryDagViewProps) {
  if (data.steps.length === 0) {
    return (
      <div className="flex items-center justify-center py-8 text-xs text-muted-foreground">
        No steps recorded.
      </div>
    );
  }

  return (
    <div className="flex flex-col p-2">
      {data.steps.map((step, i) => (
        <StepCard
          key={`${step.toolName}-${i}`}
          step={step}
          index={i}
          isLast={i === data.steps.length - 1}
        />
      ))}
    </div>
  );
}

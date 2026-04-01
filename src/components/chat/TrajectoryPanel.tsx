import React from "react";
import { useAtomValue } from "jotai";
import { motion, AnimatePresence } from "framer-motion";
import { X } from "lucide-react";
import { trajectoryByChatIdAtom } from "@/atoms/trajectoryAtoms";
import { TrajectoryDagView } from "./TrajectoryDagView";

// ─── Types ────────────────────────────────────────────────────────────────────

interface TrajectoryPanelProps {
  chatId: number;
  isOpen: boolean;
  onClose: () => void;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function StatusBadge({ status }: { status: string }) {
  const variants: Record<string, string> = {
    active: "bg-blue-500/15 text-blue-400",
    done: "bg-green-500/15 text-green-400",
    aborted: "bg-yellow-500/15 text-yellow-400",
    error: "bg-red-500/15 text-red-400",
  };
  const cls = variants[status] ?? "bg-muted text-muted-foreground";
  return (
    <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${cls}`}>
      {status}
    </span>
  );
}

// ─── TrajectoryPanel ─────────────────────────────────────────────────────────

/**
 * Side-drawer that displays the trajectory (DAG timeline) for a given chat.
 * Slides in from the right. Controlled by isOpen / onClose props.
 */
export function TrajectoryPanel({ chatId, isOpen, onClose }: TrajectoryPanelProps) {
  const trajectoryMap = useAtomValue(trajectoryByChatIdAtom);
  const data = trajectoryMap.get(chatId);

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          {/* Backdrop */}
          <motion.div
            key="trajectory-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="fixed inset-0 z-40 bg-black/30"
            onClick={onClose}
            aria-hidden="true"
          />

          {/* Panel */}
          <motion.div
            key="trajectory-panel"
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", stiffness: 320, damping: 32 }}
            className="fixed inset-y-0 right-0 z-50 flex w-96 flex-col bg-background border-l border-border shadow-xl"
            role="dialog"
            aria-label="Trajectory panel"
          >
            {/* Header */}
            <div className="flex shrink-0 items-center gap-2 border-b border-border px-4 py-3">
              <span className="text-sm font-semibold text-foreground">
                Trajectory
              </span>
              {data && <StatusBadge status={data.status} />}
              <button
                onClick={onClose}
                className="ml-auto rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                aria-label="Close trajectory panel"
              >
                <X size={15} />
              </button>
            </div>

            {/* Meta */}
            {data && (
              <div className="flex shrink-0 items-center gap-3 border-b border-border px-4 py-2 text-[11px] text-muted-foreground">
                <span>
                  <span className="opacity-60">req </span>
                  <span className="font-mono">{data.requestId.slice(0, 8)}</span>
                </span>
                <span>
                  <span className="opacity-60">steps </span>
                  {data.steps.length}
                </span>
                <span className="ml-auto opacity-50">
                  {new Date(data.createdAt).toLocaleTimeString()}
                </span>
              </div>
            )}

            {/* Body */}
            <div className="min-h-0 flex-1 overflow-y-auto">
              {!data ? (
                <div className="flex items-center justify-center py-16 text-xs text-muted-foreground">
                  No trajectory recorded yet.
                </div>
              ) : (
                <TrajectoryDagView data={data} />
              )}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
